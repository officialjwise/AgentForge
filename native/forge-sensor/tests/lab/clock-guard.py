#!/usr/bin/env python3
"""Pause and clock guard for lab runs (DC-SEN-049; gate decision report section 4, test 6).

Lab tooling, not product code. Runs on the Mac, the lab's control plane, and reads only:

  clock-guard.py snapshot --out <file> [--vm agentforge-lab] [--ssh-host agentforge-lab]
      [--expect-hostname agentforge-lab]
    One snapshot: the Mac's wall clock and its sleep-inclusive CLOCK_MONOTONIC around the
    guest read, the VirtualBox state and state-change time (read twice), and, through one
    bounded `ssh -o BatchMode=yes` command running `python3 -I` on the guest, the guest's
    boot ID, CLOCK_REALTIME, CLOCK_MONOTONIC, CLOCK_BOOTTIME (the reading of eight exchanges
    with the shortest round trip, NTP style), the kernel's adjtimex() state
    (modes 0: read-only, unprivileged), timedatectl's NTPSynchronized and the last offset
    systemd-timesyncd measured. No server name or address is recorded.

  clock-guard.py judge --before <file> --after <file> [--require-utc]
      [--stated-uncertainty-ns <decimal>] [--elapsed-tolerance-ms 250]
      [--offset-change-tolerance-ms 250] [--drift-ppm 500] [--max-offset-ms 1000]
      [--json-out <file>]
    Compares the snapshots taken before and after a run. The pause guard is always required:
    the VM did not change state (a pause, resume, save or restore), the guest kept its boot
    ID, CLOCK_BOOTTIME minus CLOCK_MONOTONIC did not grow (no guest suspend), and the guest's
    CLOCK_MONOTONIC advanced as far as the Mac's sleep-inclusive CLOCK_MONOTONIC (a VM paused
    on the host, or a host sleep, stops every guest clock; only an outside reference shows it).
    The UTC guard is required with --require-utc and is otherwise reported as notes: the guest
    was synchronized at both ends, the Mac-to-guest offset stayed within a bound and did not
    change (a guest clock step), and, with --stated-uncertainty-ns (the smallest
    time_uncertainty_ns the run's records stated), the stated uncertainty covers the offsets
    the guest measured.

Limits, stated rather than hidden: the Mac's own offset from UTC is not measured, so the
Mac-to-guest offset is a consistency bound, not an error against UTC; the offset is measured
across the shortest of eight SSH round trips, so it carries that round trip's half-width;
timesyncd's offset is its last sample, up to one poll interval old; a pause shorter than the
elapsed tolerance is not detected (the defaults, fixed before any guarded run: 250 ms plus
500 ppm of the elapsed time, the most NTP slews CLOCK_MONOTONIC; the offset change allows twice
the rate, both clocks slewing). A run whose guard fails is invalid for the measurement: exclude
it, do not correct it.

Exit codes: 0 every required check passed; 1 a required check failed or could not be verified;
2 a usage or input error, or a snapshot that could not be taken.
"""

from __future__ import annotations

import argparse
import base64
import json
import re
import subprocess
import sys
import time
from pathlib import Path

SNAPSHOT_SCHEMA = "agentforge.lab.clock_snapshot"
JUDGEMENT_SCHEMA = "agentforge.lab.clock_guard"
SCHEMA_VERSION = "1.0"

# Runs on the guest through `python3 -I -c` (passed base64-encoded, so stdin stays free for the
# clock exchange). Reads only; prints one JSON line per exchange, then the facts.
GUEST_SCRIPT = r'''
import ctypes, ctypes.util, json, re, socket, subprocess, sys, time

class Timex(ctypes.Structure):
    # struct timex of <linux/timex.h> on a 64-bit kernel (208 bytes).
    _fields_ = [("modes", ctypes.c_uint), ("offset", ctypes.c_long), ("freq", ctypes.c_long),
                ("maxerror", ctypes.c_long), ("esterror", ctypes.c_long), ("status", ctypes.c_int),
                ("constant", ctypes.c_long), ("precision", ctypes.c_long),
                ("tolerance", ctypes.c_long), ("tv_sec", ctypes.c_long), ("tv_usec", ctypes.c_long),
                ("tick", ctypes.c_long), ("ppsfreq", ctypes.c_long), ("jitter", ctypes.c_long),
                ("shift", ctypes.c_int), ("stabil", ctypes.c_long), ("jitcnt", ctypes.c_long),
                ("calcnt", ctypes.c_long), ("errcnt", ctypes.c_long), ("stbcnt", ctypes.c_long),
                ("tai", ctypes.c_int), ("pad", ctypes.c_int * 11)]

def run(argv):
    try:
        done = subprocess.run(argv, capture_output=True, text=True, timeout=10)
        return done.stdout if done.returncode == 0 else None
    except Exception:
        return None

facts = {"hostname": socket.gethostname()}
with open("/proc/sys/kernel/random/boot_id") as handle:
    facts["boot_id"] = handle.read().strip()
adjtimex = None
if ctypes.sizeof(Timex) == 208:
    libc = ctypes.CDLL(ctypes.util.find_library("c"), use_errno=True)
    timex = Timex()
    state = libc.adjtimex(ctypes.byref(timex))
    if state >= 0:
        nano = bool(timex.status & 0x2000)
        adjtimex = {"clock_state": state, "status": timex.status,
                    "unsynchronized": bool(timex.status & 0x0040),
                    "offset_ns": str(timex.offset if nano else timex.offset * 1000),
                    "maxerror_us": str(timex.maxerror), "esterror_us": str(timex.esterror)}
facts["adjtimex"] = adjtimex
synchronized = run(["timedatectl", "show", "-p", "NTPSynchronized", "--value"])
facts["ntp_synchronized"] = None if synchronized is None else synchronized.strip() == "yes"
# Only the Offset line of timesync-status is kept; the server lines are never recorded.
offset = None
status = run(["timedatectl", "timesync-status"])
if status is not None:
    for line in status.splitlines():
        match = re.match(r"\s*Offset:\s*(\S+)\s*$", line)
        if match:
            offset = match.group(1)
facts["timesyncd_offset"] = offset
# Clock exchange: each "t" line from the Mac is answered at once with the guest's clocks, so the
# Mac can bracket one guest reading by a short round trip; "done" ends it with the facts.
for line in sys.stdin:
    if line.strip() != "t":
        break
    sys.stdout.write(json.dumps({"realtime_ns": str(time.clock_gettime_ns(time.CLOCK_REALTIME)),
                                 "monotonic_ns": str(time.clock_gettime_ns(time.CLOCK_MONOTONIC)),
                                 "boottime_ns": str(time.clock_gettime_ns(time.CLOCK_BOOTTIME))})
                     + "\n")
    sys.stdout.flush()
print(json.dumps(facts))
'''

_DURATION = re.compile(r"^([+-]?)(\d+(?:\.\d+)?)(ns|us|ms|s|min)$")
_UNIT_NS = {"ns": 1, "us": 1_000, "ms": 1_000_000, "s": 1_000_000_000, "min": 60_000_000_000}


def parse_duration_ns(text: str | None) -> int | None:
    """timesyncd's offset text (for example "-983us", "+1.25ms", "2s") in ns; None if unknown."""
    if text is None:
        return None
    match = _DURATION.match(text.strip())
    if match is None:
        return None
    sign, number, unit = match.groups()
    whole, _, fraction = number.partition(".")
    scale = _UNIT_NS[unit]
    value = int(whole) * scale
    if fraction:
        value += (int(fraction) * scale) // (10 ** len(fraction))
    return -value if sign == "-" else value


def mac_clocks() -> dict:
    # On macOS CLOCK_MONOTONIC keeps counting while the Mac sleeps (mach continuous time), so
    # it is the reference for a host sleep; the wall clock is recorded beside it.
    return {"wall_ns": str(time.time_ns()),
            "monotonic_ns": str(time.clock_gettime_ns(time.CLOCK_MONOTONIC))}


def vm_state(vboxmanage: str, vm: str) -> dict:
    done = subprocess.run([vboxmanage, "showvminfo", vm, "--machinereadable"],
                          capture_output=True, text=True, timeout=30)
    if done.returncode != 0:
        raise RuntimeError(f"VBoxManage showvminfo exited {done.returncode}")
    values = {}
    for line in done.stdout.splitlines():
        key, sep, value = line.partition("=")
        if sep and key in ("VMState", "VMStateChangeTime"):
            values[key] = value.strip().strip('"')
    if "VMState" not in values or "VMStateChangeTime" not in values:
        raise RuntimeError("VBoxManage did not report VMState and VMStateChangeTime")
    return {"state": values["VMState"], "state_change_time": values["VMStateChangeTime"]}


EXCHANGES = 8


def take_snapshot(args: argparse.Namespace) -> dict:
    vm_first = vm_state(args.vboxmanage, args.vm)
    encoded = base64.b64encode(GUEST_SCRIPT.encode()).decode()
    remote = f"python3 -I -c 'import base64; exec(base64.b64decode(\"{encoded}\"))'"
    process = subprocess.Popen(
        [args.ssh, "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", args.ssh_host, remote],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True)
    samples = []
    try:
        assert process.stdin is not None and process.stdout is not None
        for _ in range(EXCHANGES):
            mac_before = mac_clocks()
            process.stdin.write("t\n")
            process.stdin.flush()
            reply = process.stdout.readline()
            mac_after = mac_clocks()
            if not reply:
                break
            samples.append({"mac_before": mac_before, "mac_after": mac_after,
                            "guest": json.loads(reply)})
        process.stdin.write("done\n")
        process.stdin.close()
        facts_line = process.stdout.readline()
        returncode = process.wait(timeout=30)
    finally:
        if process.poll() is None:
            process.kill()
            process.wait()
    vm_second = vm_state(args.vboxmanage, args.vm)
    if returncode != 0 or len(samples) != EXCHANGES or not facts_line:
        raise RuntimeError(f"the guest read exited {returncode} after {len(samples)} exchanges")
    guest = json.loads(facts_line)
    if guest.get("hostname") != args.expect_hostname:
        raise RuntimeError(
            f"the guest is {guest.get('hostname')!r}, not {args.expect_hostname!r}")

    def round_trip(sample: dict) -> int:
        return int(sample["mac_after"]["wall_ns"]) - int(sample["mac_before"]["wall_ns"])

    best = min(samples, key=round_trip)
    guest.update(best["guest"])
    return {"schema": SNAPSHOT_SCHEMA, "schema_version": SCHEMA_VERSION,
            "label": "lab tooling: clock and pause guard snapshot, not sensor evidence",
            "vm_name": args.vm, "vm_first": vm_first, "vm_second": vm_second,
            "exchanges": EXCHANGES, "round_trips_ns": [str(round_trip(x)) for x in samples],
            "mac_before": best["mac_before"], "mac_after": best["mac_after"], "guest": guest}


class Judge:
    def __init__(self, require_utc: bool):
        self.require_utc = require_utc
        self.results: list[dict] = []

    def record(self, guard: str, name: str, status: str, detail: str) -> None:
        required = guard == "pause" or self.require_utc
        if status != "PASS" and not required:
            status = "NOTE" if status == "FAIL" else status
        self.results.append({"guard": guard, "name": name, "status": status,
                             "required": required, "detail": detail})

    def check(self, guard: str, name: str, ok: bool | None, detail: str) -> None:
        self.record(guard, name, "NOT_VERIFIED" if ok is None else ("PASS" if ok else "FAIL"),
                    detail)

    def failed(self) -> bool:
        return any(r["required"] and r["status"] != "PASS" for r in self.results)


def as_int(value) -> int | None:
    if isinstance(value, str) and re.fullmatch(r"-?\d+", value):
        return int(value)
    return None


def offset_window(snapshot: dict) -> tuple[int, int] | None:
    """Guest realtime minus the midpoint of the Mac's wall clock around the read, and the
    half-width of that read, in ns."""
    before = as_int(snapshot["mac_before"].get("wall_ns"))
    after = as_int(snapshot["mac_after"].get("wall_ns"))
    guest = as_int(snapshot["guest"].get("realtime_ns"))
    if None in (before, after, guest) or after < before:
        return None
    return guest - (before + after) // 2, (after - before + 1) // 2


def judge(before: dict, after: dict, args: argparse.Namespace) -> Judge:
    j = Judge(args.require_utc)
    for name, snap in (("before", before), ("after", after)):
        if snap.get("schema") != SNAPSHOT_SCHEMA or snap.get("schema_version") != SCHEMA_VERSION:
            raise ValueError(
                f"the {name} file is not a {SNAPSHOT_SCHEMA} {SCHEMA_VERSION} snapshot")

    # Pause guard.
    for name, snap in (("before", before), ("after", after)):
        first, second = snap["vm_first"], snap["vm_second"]
        j.check("pause", f"vm_running_{name}",
                first["state"] == "running" and second["state"] == "running" and
                first["state_change_time"] == second["state_change_time"],
                f"{name}: {first['state']} then {second['state']}, changed "
                f"{first['state_change_time']} then {second['state_change_time']}")
    j.check("pause", "vm_state_unchanged",
            before["vm_second"]["state_change_time"] == after["vm_first"]["state_change_time"],
            "VMStateChangeTime " + before["vm_second"]["state_change_time"] + " before, " +
            after["vm_first"]["state_change_time"] + " after (a change is a pause, resume, "
            "save or restore between the snapshots)")
    j.check("pause", "same_guest_boot", before["guest"].get("boot_id") ==
            after["guest"].get("boot_id") and bool(before["guest"].get("boot_id")),
            f"boot ID {before['guest'].get('boot_id')} before, "
            f"{after['guest'].get('boot_id')} after")

    def suspend_gap(snap: dict) -> int | None:
        boot = as_int(snap["guest"].get("boottime_ns"))
        mono = as_int(snap["guest"].get("monotonic_ns"))
        return None if boot is None or mono is None else boot - mono

    gap_before, gap_after = suspend_gap(before), suspend_gap(after)
    grew = None if gap_before is None or gap_after is None else gap_after - gap_before
    j.check("pause", "no_guest_suspend", None if grew is None else grew <= 1_000_000,
            "CLOCK_BOOTTIME minus CLOCK_MONOTONIC grew by "
            f"{'unknown' if grew is None else str(grew) + ' ns'} (more than 1 ms is a suspend)")

    mac_elapsed = None
    lo = as_int(before["mac_after"].get("monotonic_ns"))
    hi = as_int(after["mac_before"].get("monotonic_ns"))
    lo_wide = as_int(before["mac_before"].get("monotonic_ns"))
    hi_wide = as_int(after["mac_after"].get("monotonic_ns"))
    guest_elapsed = None
    g_lo = as_int(before["guest"].get("monotonic_ns"))
    g_hi = as_int(after["guest"].get("monotonic_ns"))
    if None not in (lo, hi, lo_wide, hi_wide, g_lo, g_hi):
        mac_elapsed = (hi - lo, hi_wide - lo_wide)  # the guest reads fall inside the wide span
        guest_elapsed = g_hi - g_lo
    if mac_elapsed is None or guest_elapsed is None:
        j.check("pause", "guest_kept_time_with_the_mac", None, "a clock is missing")
    else:
        narrow, wide = mac_elapsed
        # NTP may slew CLOCK_MONOTONIC's rate by up to 500 ppm; the tolerance allows that.
        tolerance = args.elapsed_tolerance_ms * 1_000_000 + wide * args.drift_ppm // 1_000_000
        ok = narrow - tolerance <= guest_elapsed <= wide + tolerance
        j.check("pause", "guest_kept_time_with_the_mac", ok,
                f"guest CLOCK_MONOTONIC advanced {guest_elapsed} ns; the Mac's sleep-inclusive "
                f"CLOCK_MONOTONIC {narrow} to {wide} ns (tolerance {tolerance} ns: "
                f"{args.elapsed_tolerance_ms} ms and {args.drift_ppm} ppm; less on the guest is "
                "a pause or a host sleep)")

    # UTC guard.
    for name, snap in (("before", before), ("after", after)):
        guest = snap["guest"]
        adj = guest.get("adjtimex")
        known = guest.get("ntp_synchronized") is not None and adj is not None
        ok = None if not known else (guest["ntp_synchronized"] and not adj["unsynchronized"] and
                                     adj["clock_state"] != 5)
        j.check("utc", f"guest_synchronized_{name}", ok,
                f"{name}: NTPSynchronized {guest.get('ntp_synchronized')}, adjtimex "
                + ("unavailable" if adj is None else
                   f"state {adj['clock_state']} status {adj['status']:#x} maxerror "
                   f"{adj['maxerror_us']} us"))
    windows = (offset_window(before), offset_window(after))
    max_offset = args.max_offset_ms * 1_000_000
    for name, window in zip(("before", "after"), windows):
        j.check("utc", f"mac_guest_offset_bounded_{name}",
                None if window is None else abs(window[0]) <= max_offset + window[1],
                f"{name}: guest minus Mac {'unknown' if window is None else window[0]} ns, "
                f"read half-width {'unknown' if window is None else window[1]} ns, bound "
                f"{args.max_offset_ms} ms (the Mac's own UTC offset is not measured)")
    if None in windows:
        j.check("utc", "mac_guest_offset_stable", None, "an offset is unknown")
    else:
        change = windows[1][0] - windows[0][0]
        first = as_int(before["mac_before"]["wall_ns"]) or 0
        span = max(0, (as_int(after["mac_after"]["wall_ns"]) or first) - first)
        # Both clocks may slew by up to the drift rate, in opposite directions.
        allowed = (args.offset_change_tolerance_ms * 1_000_000 + windows[0][1] + windows[1][1] +
                   span * 2 * args.drift_ppm // 1_000_000)
        j.check("utc", "mac_guest_offset_stable", abs(change) <= allowed,
                f"the offset changed {change} ns, allowed {allowed} ns (a larger change is a "
                "clock step)")
    if args.stated_uncertainty_ns is not None:
        stated = as_int(args.stated_uncertainty_ns)
        if stated is None or stated < 0:
            raise ValueError("--stated-uncertainty-ns must be a non-negative decimal")
        offsets = []
        for snap in (before, after):
            adj = snap["guest"].get("adjtimex")
            offsets.append(parse_duration_ns(snap["guest"].get("timesyncd_offset")))
            offsets.append(None if adj is None else as_int(adj.get("offset_ns")))
        known = [abs(value) for value in offsets if value is not None]
        j.check("utc", "stated_uncertainty_covers_measured_offset",
                None if not known else stated >= max(known),
                f"stated {stated} ns; largest measured offset "
                f"{'unknown' if not known else str(max(known)) + ' ns'} (timesyncd's last "
                "sample and the kernel's remaining offset, at both ends)")
    return j


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="command", required=True)
    snap = sub.add_parser("snapshot")
    snap.add_argument("--out", required=True)
    snap.add_argument("--vm", default="agentforge-lab")
    snap.add_argument("--ssh-host", default="agentforge-lab")
    snap.add_argument("--expect-hostname", default="agentforge-lab")
    snap.add_argument("--vboxmanage", default="VBoxManage", help=argparse.SUPPRESS)
    snap.add_argument("--ssh", default="ssh", help=argparse.SUPPRESS)
    jud = sub.add_parser("judge")
    jud.add_argument("--before", required=True)
    jud.add_argument("--after", required=True)
    jud.add_argument("--require-utc", action="store_true")
    jud.add_argument("--stated-uncertainty-ns")
    jud.add_argument("--elapsed-tolerance-ms", type=int, default=250)
    jud.add_argument("--offset-change-tolerance-ms", type=int, default=250)
    jud.add_argument("--drift-ppm", type=int, default=500)
    jud.add_argument("--max-offset-ms", type=int, default=1000)
    jud.add_argument("--json-out")
    dur = sub.add_parser("parse-duration", help=argparse.SUPPRESS)
    dur.add_argument("text")
    try:
        args = parser.parse_args(argv)
    except SystemExit as exit_:
        return 2 if exit_.code else 0

    if args.command == "parse-duration":
        value = parse_duration_ns(args.text)
        print("unknown" if value is None else value)
        return 0 if value is not None else 1
    if args.command == "snapshot":
        out = Path(args.out)
        if out.exists():
            print(f"clock-guard: {out} exists; a snapshot is never overwritten", file=sys.stderr)
            return 2
        try:
            snapshot = take_snapshot(args)
        except (RuntimeError, OSError, ValueError, subprocess.TimeoutExpired) as error:
            print(f"clock-guard: no snapshot: {error}", file=sys.stderr)
            return 2
        with out.open("x", encoding="utf-8") as handle:
            json.dump(snapshot, handle, indent=2)
            handle.write("\n")
        print(f"clock-guard: snapshot written to {out}")
        return 0

    if args.json_out and Path(args.json_out).exists():
        print(f"clock-guard: {args.json_out} exists; a judgement is never overwritten",
              file=sys.stderr)
        return 2
    try:
        before = json.loads(Path(args.before).read_text(encoding="utf-8"))
        after = json.loads(Path(args.after).read_text(encoding="utf-8"))
        result = judge(before, after, args)
    except (OSError, ValueError, KeyError, TypeError) as error:
        print(f"clock-guard: input error: {error}", file=sys.stderr)
        return 2
    for item in result.results:
        print(f"{item['status']} {item['guard']}/{item['name']}: {item['detail']}")
    verdict = "FAIL" if result.failed() else "PASS"
    print(f"clock guard {verdict} (pause guard required; UTC guard "
          f"{'required' if args.require_utc else 'reported only'})")
    if args.json_out:
        with Path(args.json_out).open("x", encoding="utf-8") as handle:
            json.dump({"schema": JUDGEMENT_SCHEMA, "schema_version": SCHEMA_VERSION,
                       "verdict": verdict, "require_utc": args.require_utc,
                       "checks": result.results}, handle, indent=2)
            handle.write("\n")
    return 1 if result.failed() else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
