#!/usr/bin/env python3
"""CTest: the keyless frame check and the keyed audit agree on a spool written by the library.

Usage: python3 -I spool_audit_crosscheck.py FRAMES_CHECK.py AUDIT_BINARY FIXTURE_BINARY

Writes a fixture state directory with the fixture helper (the spool library, in this process
tree only), then compares, per segment, the number of frames the keyless Python check walks with
the number of records the audit authenticates. Then it tampers with copies (a flipped ciphertext
byte, a truncated tail) and checks that both tools see the same structure and that only the audit
sees the flipped byte. Standard library only; deterministic.
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile


def run(command, expected):
    result = subprocess.run(command, capture_output=True, text=True, timeout=60, check=False)
    if result.returncode not in expected:
        sys.exit("FAIL: %s exited %d (expected %s)\nstdout: %s\nstderr: %s" % (
            command, result.returncode, expected, result.stdout[:2000], result.stderr[:2000]))
    return result.returncode, (json.loads(result.stdout) if result.stdout.strip() else None)


def check(condition, message):
    if not condition:
        sys.exit("FAIL: " + message)


def main(argv):
    if len(argv) != 3:
        sys.exit("usage: spool_audit_crosscheck.py FRAMES_CHECK.py AUDIT_BINARY FIXTURE_BINARY")
    frames_check, audit, fixture = argv
    python = [sys.executable, "-I", frames_check]
    root = tempfile.mkdtemp(prefix="agentforge-spool-crosscheck-")
    os.chmod(root, 0o700)
    try:
        state = os.path.join(root, "state")
        run([fixture, state], {0})

        def both(directory, audit_exit, frames_exit):
            _, audit_report = run([audit, "--state-dir", directory, "--key-file",
                                   os.path.join(state, "spool.key")], {audit_exit})
            _, frames_report = run(python + ["--state-dir", directory], {frames_exit})
            return audit_report, frames_report

        audit_report, frames_report = both(state, 0, 0)
        check(frames_report["totals"]["segments"] >= 2, "the fixture must span segments")
        check(frames_report["totals"]["segments"] == audit_report["summary"]["segments"],
              "segment counts differ")
        by_file = {segment["file"]: segment for segment in audit_report["segments"]}
        for segment in frames_report["segments"]:
            counterpart = by_file[segment["file"]]
            check(segment["frames"] == counterpart["authenticated_records"],
                  "frame count differs in %s: %d walked, %d authenticated" % (
                      segment["file"], segment["frames"], counterpart["authenticated_records"]))
        check(frames_report["totals"]["frames"] == audit_report["summary"]["records"],
              "total frames differ from total records")
        check(audit_report["summary"]["loss_markers"] >= 1, "the fixture must hold a loss marker")
        check(frames_report["commit"]["checksum_ok"] and audit_report["commit"]["valid"],
              "the commit state must verify in both")
        check(frames_report["commit"]["settled_through"] == audit_report["commit"]["settled_through"],
              "settled-through positions differ")
        check(frames_report["commit"]["out_of_order"] == audit_report["commit"]["out_of_order"],
              "out-of-order entries differ")

        # A flipped ciphertext byte: the keyless walk still counts the frame, the audit does not.
        flipped = os.path.join(root, "flipped")
        shutil.copytree(state, flipped)
        first = sorted(name for name in os.listdir(flipped) if name.startswith("segment-"))[0]
        path = os.path.join(flipped, first)
        with open(path, "r+b") as handle:
            data = bytearray(handle.read())
            data[94 + 4 + 8 + 10] ^= 0x01  # the first frame's sealed body
            handle.seek(0)
            handle.write(data)
        audit_report, frames_report = both(flipped, 1, 0)
        check(frames_report["totals"]["frames"] == audit_report["summary"]["records"] + 1,
              "the audit must not count the flipped frame")
        check(audit_report["summary"]["unauthenticated"] == 1, "one unauthenticated frame expected")

        # A truncated tail: both see a torn final frame and agree on the records before it.
        torn = os.path.join(root, "torn")
        shutil.copytree(state, torn)
        last = sorted(name for name in os.listdir(torn) if name.startswith("segment-"))[-1]
        path = os.path.join(torn, last)
        os.truncate(path, os.path.getsize(path) - 10)
        audit_report, frames_report = both(torn, 1, 1)
        check(frames_report["totals"]["torn"] == 1 and audit_report["summary"]["torn"] == 1,
              "both tools must report one torn frame")
        check(frames_report["totals"]["frames"] == audit_report["summary"]["records"],
              "frame and record counts differ after truncation")

        # A corrupted commit checksum is seen by both.
        broken = os.path.join(root, "broken")
        shutil.copytree(state, broken)
        with open(os.path.join(broken, "commit"), "r+b") as handle:
            data = bytearray(handle.read())
            data[30] ^= 0x01
            handle.seek(0)
            handle.write(data)
        audit_report, frames_report = both(broken, 1, 1)
        check(not frames_report["commit"]["checksum_ok"] and not audit_report["commit"]["valid"],
              "both tools must reject the commit state")
        print("OK: %d segments, %d frames/records agree" % (
            frames_report["totals"]["segments"], frames_report["totals"]["frames"]))
        return 0
    finally:
        shutil.rmtree(root, ignore_errors=True)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
