#!/usr/bin/env python3
"""The final record of a capacity pilot series, on the Mac (docs/evidence/phase-1d-p/
pilot-preregistration.md section 3). Reads files only; Python 3 standard library.

  pilot-final.py --series DIR --mac DIR --out FILE

--series is the copied series directory, beside the copied run directories; --mac is the directory of
pilot-start.py (host-mac.ndjson, conditions.json, transfer.json, the toolchain records, clock/). A
series that was cut off has no pilot.json: then series.json, starts.ndjson and rows.ndjson are enough,
and the status is "interrupted".

The record says for each repetition whether the host disturbed it (host_limited, with sample and
limit), and for each cell (rate and configuration) the variation of throughput and CPU, the spread of
the latencies and whether the repetitions agree about loss. "acceptance" says whether the pilot is
usable; nothing is adjusted, and nothing here judges capacity. A value that is missing is null and never
meets a rule.

Exit status: 0 the record was written, whatever it says; 2 usage, or a series that cannot be read.
"""

import argparse
import datetime
import json
import os
import re
import statistics
import sys

GAP_S = 20
OTHER_CPU_PERCENT = 200
STEAL_SHARE = 0.01
MEMORY_FULL_SHARE = 0.01
CV_THRESHOLD = 0.05
CONTROL_MIN_SHARE = 0.95
MIN_COUNTED = 4
LATENCIES = ("send_to_ack", "append_to_ack")
RAW = {"I1": ("capacity-step.json", "summary.json", "events.ndjson", "health.ndjson"),
       "I2": ("capacity-step.json", "summary.json", "events.ndjson", "health.ndjson", "lifecycle.ndjson",
              "latency.ndjson")}
METHOD = {
    "percentiles": "nearest rank",
    "cv": "sample standard deviation (n - 1) / mean, over the counted repetitions; null with fewer than two",
    "spread": "(largest - smallest) / median, over the counted repetitions; null with fewer than two",
    "counted": "valid and not host_limited",
    "window": "from the first CPU reading to the later of the end of the drain and the last CPU reading",
    "clocks": "the Mac's times are converted to the lab's with the difference measured before and after each run; what "
              "holds must hold with both",
    "host_samples": "states are judged in every sample inside the window; the CPU of other programs also in "
                    "the first sample after it, whose interval reaches into it; growing counters between the "
                    "last sample before the window and the first after it",
    "p99": "for information only; the smallest sample count for p99 is not set by this pilot",
    "loss": "by stage and category, never summed"}


def member(value, *path):
    for name in path:
        value = value.get(name) if isinstance(value, dict) else None
    return value


def integer(value):
    """A count or a decimal string; None for anything else."""
    if isinstance(value, bool):
        return None
    if isinstance(value, str) and re.fullmatch(r"0|[1-9][0-9]{0,19}", value):
        return int(value)
    return value if isinstance(value, int) and value >= 0 else None


def load(path):
    try:
        with open(path, encoding="utf-8") as file:
            return json.load(file)
    except (OSError, ValueError):
        return None


def lines(path):
    """The JSON lines of a file; a line that is cut off or not JSON is counted, not read."""
    good, bad = [], 0
    try:
        with open(path, encoding="utf-8", errors="replace") as file:
            for text in file:
                try:
                    value = json.loads(text)
                except ValueError:
                    value = None
                if isinstance(value, dict):
                    good.append(value)
                else:
                    bad += 1
    except OSError:
        pass
    return good, bad


def seconds(utc):
    """Seconds since 1970 of a UTC time with up to nine decimals; None when it is not one."""
    match = re.fullmatch(r"(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(\.\d{1,9})?Z", utc) if isinstance(utc, str) else None
    if match is None:
        return None
    whole = datetime.datetime.strptime(match[1] + "+0000", "%Y-%m-%dT%H:%M:%S%z").timestamp()
    return whole + float(match[2] or 0)


# --- host_limited --------------------------------------------------------------------------------

def timed(samples):
    pairs = [(seconds(sample.get("utc")), sample) for sample in samples]
    return sorted((pair for pair in pairs if pair[0] is not None), key=lambda pair: pair[0])


def around(samples, start, end):
    """The samples inside the window, the last one before it and the first one after it."""
    before = [pair for pair in samples if pair[0] < start]
    after = [pair for pair in samples if pair[0] > end]
    return ([pair for pair in samples if start <= pair[0] <= end], before[-1] if before else None,
            after[0] if after else None)


def gap_reasons(host, inside, start, end):
    times = [start, *(at for at, _ in inside), end]
    widest = max(later - earlier for earlier, later in zip(times, times[1:]))
    if not inside or widest > GAP_S:
        return [{"rule": 3, "host": host, "what": "time without a sample", "value_s": round(widest, 1),
                 "samples_in_window": len(inside), "limit": f"at least one sample, and none more than {GAP_S} s apart"}]
    return []


def mac_reasons(samples, start, end):
    inside, before, after = around(samples, start, end)
    reasons = gap_reasons("mac", inside, start, end)

    def judge(rule, name, sample, good, limit):
        if not good:
            reasons.append({"rule": rule, "host": "mac", "what": name, "value": sample.get(name),
                            "limit": limit, "utc": sample.get("utc")})

    for _, sample in inside:
        judge(1, "power", sample, sample.get("power") == "AC", "AC")
        judge(1, "low_power_mode", sample, sample.get("low_power_mode") == 0, "0")
        judge(1, "heat_warning", sample, sample.get("heat_warning") is False, "false")
        judge(1, "pressure_level", sample, sample.get("pressure_level") == 1, "1")
        judge(2, "listed_programs", sample, sample.get("listed_programs") == [], "none")
    for _, sample in inside + ([after] if after else []):
        used = sample.get("cpu_others_percent")
        judge(5, "cpu_others_percent", sample, isinstance(used, (int, float)) and used <= OTHER_CPU_PERCENT,
              f"{OTHER_CPU_PERCENT}")
    edges = [before, *inside, after]
    for name in ("sleep_time", "wake_time"):
        values = {None if pair is None else pair[1].get(name) for pair in edges}
        if len(values) != 1 or None in values:
            reasons.append({"rule": 1, "host": "mac", "what": name, "value": sorted(map(str, values)),
                            "limit": "known and unchanged from before the window to after it"})
    return reasons


def cpu_counters(sample):
    """(steal, all) ticks of the CPU line of /proc/stat; guest time is part of user time."""
    fields = str(sample.get("cpu")).split()
    if len(fields) < 9 or fields[0] != "cpu" or not all(field.isdigit() for field in fields[1:]):
        return None
    ticks = [int(field) for field in fields[1:9]]
    return ticks[7], sum(ticks)


def memory_full_us(sample):
    match = re.search(r"^full .*\btotal=(\d+)", str(member(sample, "pressure", "memory")), re.MULTILINE)
    return int(match[1]) if match else None


def lab_reasons(samples, start, end):
    """The reasons, and the figures they rest on."""
    inside, before, after = around(samples, start, end)
    reasons = gap_reasons("lab", inside, start, end)
    figures = {"steal_share": None, "memory_full_share_of_window": None}
    if before is not None and after is not None:
        first, last = cpu_counters(before[1]), cpu_counters(after[1])
        if first and last and last[1] > first[1] and last[0] >= first[0]:
            figures["steal_share"] = (last[0] - first[0]) / (last[1] - first[1])
        first, last = memory_full_us(before[1]), memory_full_us(after[1])
        if first is not None and last is not None and last >= first and end > start:
            figures["memory_full_share_of_window"] = (last - first) / 1e6 / (end - start)
    for rule, name, limit in ((4, "steal_share", STEAL_SHARE), (6, "memory_full_share_of_window", MEMORY_FULL_SHARE)):
        if figures[name] is None or figures[name] > limit:
            reasons.append({"rule": rule, "host": "lab", "what": name, "value": figures[name], "limit": limit})
    return reasons, figures


def clock_offsets(clock_dir, number):
    """How far the lab's clock was ahead of the Mac's, in seconds, by the snapshot before a run and by the one after
    it (clock-guard.py: against the middle of the Mac's two readings); None for one that is not known."""
    found = []
    for phase in ("before", "after"):
        snapshot = load(os.path.join(clock_dir, f"{number}-{phase}.json"))
        first, last = (integer(member(snapshot, name, "wall_ns")) for name in ("mac_before", "mac_after"))
        guest = integer(member(snapshot, "guest", "realtime_ns"))
        found.append(None if None in (first, last, guest) or last < first else (guest - (first + last) // 2) / 1e9)
    return found


def host_figures(row, mac, lab, offsets):
    """Whether a host disturbed the run, why, and the figures. The window and the lab's samples are in the lab's
    time, the Mac's samples and answers in the Mac's: these are converted with offsets, the two of clock_offsets().
    What holds must hold with both."""
    window = row.get("window")
    moments = {name: seconds(member(window, name, "utc")) for name in ("cpu_start", "drain_end", "cpu_end")}
    if None in moments.values():
        return True, [{"rule": 3, "what": "window", "value": None, "limit": "known"}], {}
    start, end = moments["cpu_start"], max(moments["drain_end"], moments["cpu_end"])
    reasons, figures = lab_reasons(lab, start, end)
    figures["lab_ahead_s"] = offsets
    if None in offsets:
        return True, reasons + [{"rule": 3, "host": "mac", "what": "difference between the clocks", "value": offsets,
                                 "limit": "known before and after the run"}], figures
    # The Mac's own two answers must enclose the window, or its samples are not those of this repetition.
    asked = [seconds(member(row, "clock_guard", phase, "utc")) for phase in ("before", "after")]
    found = {}
    for offset in offsets:
        for reason in mac_reasons([(at + offset, sample) for at, sample in mac], start, end):
            found.setdefault((reason["rule"], reason["what"], reason.get("utc")), reason)
        if None in asked or not asked[0] + offset <= start <= end <= asked[1] + offset:
            found["asked"] = {"rule": 3, "host": "mac", "what": "window outside the Mac's two clock answers",
                              "value": [member(row, "clock_guard", phase, "utc") for phase in ("before", "after")],
                              "limit": "the window between them"}
    reasons = [*found.values(), *reasons]
    return bool(reasons), reasons, figures


# --- figures -------------------------------------------------------------------------------------

def cv(values):
    if len(values) < 2 or None in values or statistics.mean(values) <= 0:
        return None
    return statistics.stdev(values) / statistics.mean(values)


def spread(values):
    if len(values) < 2 or None in values or statistics.median(values) <= 0:
        return None
    return (max(values) - min(values)) / statistics.median(values)


def throughput(row):
    events = (integer(row.get("records_accepted_by_sink")) if row.get("configuration") == "I1"
              else integer(member(row, "delivery", "receiver_events")))
    elapsed = integer(row.get("workload_elapsed_ns"))
    return None if events is None or not elapsed else events / (elapsed / 1e9)


def thread_ns(row, role):
    found = [integer(thread.get("ns")) for thread in member(row, "loader_cpu", "threads") or []
             if thread.get("role") == role]
    return found[0] if len(found) == 1 else None


def row_record(row, mac, lab, clock_dir):
    limited, reasons, figures = host_figures(row, mac, lab, clock_offsets(clock_dir, row.get("number")))
    record = {name: row.get(name) for name in (
        "number", "purpose", "round", "rate", "configuration", "run_dir", "step_exit", "result", "invalid_reasons")}
    record.update({
        "class": member(row, "classification", "class"), "class_reasons": member(row, "classification", "reasons"),
        "pacing_met": member(row, "pacing", "met"), "clock_guard": member(row, "clock_guard", "verdict"),
        "host_limited": limited, "host_limited_reasons": reasons, "host_figures": figures,
        "counted": row.get("result") == "valid" and not limited,
        "throughput_per_second": throughput(row),
        "loader_cpu_ns": integer(member(row, "loader_cpu", "process_ns")),
        "receiver_cpu_ns": integer(member(row, "receiver_cpu", "ns")),
        "control_share": None,
        "queue_high_watermark": member(row, "health_figures", "queue", "high_watermark"),
        "time_at_capacity_ms": member(row, "health_figures", "time_at_capacity", "time_at_capacity_ms"),
        "losses": row.get("losses")})
    planned, done = integer(member(row, "control", "planned")), integer(member(row, "control", "operations"))
    if planned and done is not None:
        record["control_share"] = done / planned
    if row.get("configuration") == "I2":
        record["latency"] = {name: member(row, "delivery", "latency", name) for name in LATENCIES}
    return record


def cell_record(rate, configuration, rows, records):
    own = [(row, record) for row, record in zip(rows, records)
           if row.get("rate") == rate and row.get("configuration") == configuration]
    counted = [(row, record) for row, record in own if record["counted"]]
    invalid = [row for row, _ in own if row.get("result") == "invalid"]
    pacing = [row for row in invalid if row.get("invalid_reasons") == ["pacing"]
              and member(row, "pacing", "met") is False]
    classes = [record["class"] for _, record in counted]
    cell = {"rate": rate, "configuration": configuration, "repetitions": len(own),
            "valid": sum(row.get("result") == "valid" for row, _ in own), "invalid": len(invalid),
            "invalid_pacing_only": len(pacing),
            "generator_limited": len(invalid) >= 3 and len(pacing) == len(invalid),
            "host_limited": sum(record["host_limited"] for _, record in own), "counted": len(counted),
            "throughput_per_second_mean": None,
            "cv": {"throughput": cv([record["throughput_per_second"] for _, record in counted]),
                   "loader_cpu_total": cv([record["loader_cpu_ns"] for _, record in counted]),
                   "receiver_cpu_total": cv([record["receiver_cpu_ns"] for _, record in counted])},
            "loss_free_repetitions": classes.count("loss_free"),
            "loss_agrees": len(set(classes)) == 1 if classes else None}
    rates = [record["throughput_per_second"] for _, record in counted]
    if rates and None not in rates:
        cell["throughput_per_second_mean"] = statistics.mean(rates)
    cell["cv_above_provisional_threshold"] = sorted(
        name for name, value in cell["cv"].items() if value is not None and value > CV_THRESHOLD)
    roles = sorted({thread.get("role") for row, _ in counted for thread in member(row, "loader_cpu", "threads") or []},
                   key=str)
    cell["cv_threads_for_information"] = {str(role): cv([thread_ns(row, role) for row, _ in counted])
                                          for role in roles}
    if configuration == "I2":
        cell["latency_spread"] = {
            name: {point: spread([integer(member(row, "delivery", "latency", name, point)) for row, _ in counted])
                   for point in ("p50", "p95")} for name in LATENCIES}
    return cell


def latency_proposal(cells, rates):
    """Rule 2: per latency the largest spread of p50 and p95 at the low and the middle point."""
    low = sorted(rates)[:2]
    result = {}
    for name in LATENCIES:
        found = [(member(cell, "latency_spread", name, point), cell["rate"], point) for cell in cells
                 if cell["configuration"] == "I2" and cell["rate"] in low for point in ("p50", "p95")]
        known = [entry for entry in found if entry[0] is not None]
        result[name] = {"largest_spread": max(known)[0], "rate": max(known)[1], "at": max(known)[2]} \
            if known and len(known) == len(found) else None
    return {"rates": low, **result, "note": "a proposal for the owner, not a rule"}


# --- acceptance ----------------------------------------------------------------------------------

def raw_records(rows, root, manifest):
    """The files of the raw records that the manifest does not list."""
    listed = set()
    try:
        with open(manifest, encoding="utf-8") as file:
            listed = {line.rstrip("\n").split("  ", 1)[-1] for line in file}
    except OSError:
        pass
    missing = []
    for row in rows:
        run = os.path.basename(str(row.get("run_dir")))
        missing += [f"{run}/{name}" for name in RAW.get(row.get("configuration"), ("unknown configuration",))
                    if f"{run}/{name}" not in listed or not os.path.isfile(os.path.join(root, run, name))]
    return missing


def not_fresh(rows):
    """What does not show a fresh loader, collector and receiver in every repetition."""
    problems = []
    loaders = [(member(row, "loader_cpu", "pid"), member(row, "loader_cpu", "start_time")) for row in rows]
    if any(None in loader for loader in loaders) or len(set(loaders)) != len(loaders):
        problems.append("loader process")
    delivery = [row.get("delivery") for row in rows if row.get("configuration") == "I2"]
    for name, path in (("collector certificate", ("collector_certificate_sha256",)),
                       ("stream nonce", ("stream", "stream_nonce"))):
        values = [member(entry, *path) for entry in delivery]
        if None in values or len(set(values)) != len(values):
            problems.append(name)
    if any(member(entry, "receiver_recovered_entries") != 0 for entry in delivery):
        problems.append("receiver store")
    if any(member(entry, "first_sequence") != "1" for entry in delivery):
        problems.append("first sequence")
    return problems


def acceptance(pilot, rows, records, cells, mac_dir, series_dir):
    rules = []

    def rule(text, met, value):
        rules.append({"rule": text, "met": bool(met), "value": value})

    counted = [record for record in records if record["counted"]]
    rule("the series is complete", pilot.get("status") == "complete" and bool(rows), pilot.get("status"))
    conditions = load(os.path.join(mac_dir, "conditions.json"))
    checks = member(conditions, "checks") or []
    failed = [entry.get("name") for entry in checks if entry.get("ok") is not True]
    rule("every start condition held", checks and not failed and member(conditions, "quiet", "ok") is True,
         {"checks": len(checks), "failed": failed, "quiet": member(conditions, "quiet", "ok")})
    rule(f"at least {MIN_COUNTED} repetitions in every cell that are valid and not host_limited",
         cells and all(cell["counted"] >= MIN_COUNTED for cell in cells),
         {f"{cell['rate']} {cell['configuration']}": cell["counted"] for cell in cells})
    exits = [row.get("step_exit") for row in rows]
    rule("every repetition passed the harness's own checks",
         rows and all(code == 0 for code in exits) and all(row.get("result") != "failed" for row in rows),
         {"not_passed": [row.get("number") for row in rows if row.get("step_exit") != 0 or row.get("result") == "failed"]})
    judged = {row.get("number"): member(load(os.path.join(mac_dir, "clock", f"{row.get('number')}-judge.json")),
                                        "verdict") for row in rows}
    unguarded = [row.get("number") for row in rows
                 if member(row, "clock_guard", "verdict") != "pass" or judged[row.get("number")] != "PASS"]
    rule("every repetition passed the clock guard, in the row and in the Mac's own file", rows and not unguarded,
         {"not_passed": unguarded})
    before, after = (load(os.path.join(mac_dir, f"toolchain-{when}.json")) for when in ("before", "after"))
    verdict = load(os.path.join(mac_dir, "toolchain-verdict.json"))
    packages = [member(record, "dpkg_history", "last_entry") for record in (before, after)]
    unchanged = member(verdict, "unchanged") is True and packages[0] is not None and packages[0] == packages[1]
    rule("the toolchain and the installed packages did not change during the series", unchanged,
         {"build_inputs_unchanged": member(verdict, "unchanged"), "last_package_change": packages})
    rule("the programs did not change during the series", pilot.get("programs_unchanged") is True,
         pilot.get("programs_unchanged"))
    shares = [record["control_share"] for record in counted]
    rule("W-control did at least 95 % of its planned operations in every counted repetition",
         shares and all(share is not None and share >= CONTROL_MIN_SHARE for share in shares),
         {"smallest_share": min(shares) if shares and None not in shares else None})
    problems = not_fresh([row for row in rows if row.get("result") != "failed"])
    rule("every repetition had a fresh loader, collector and receiver", rows and not problems,
         {"not_shown": problems})
    transfer = load(os.path.join(mac_dir, "transfer.json"))
    missing = raw_records(rows, os.path.dirname(series_dir), os.path.join(series_dir, "MANIFEST.sha256"))
    rule("every repetition's raw record is preserved with digests",
         rows and member(transfer, "mac", "verified") is True and not missing,
         {"copy_verified": member(transfer, "mac", "verified"),
          "manifest_sha256": member(transfer, "mac", "manifest_sha256"), "missing": missing})
    return rules, unchanged


def interrupted(series_dir):
    """The series from its header and its lines, when no summary was written."""
    header = load(os.path.join(series_dir, "series.json"))
    if not isinstance(header, dict):
        return None
    rows, bad = lines(os.path.join(series_dir, "rows.ndjson"))
    starts, _ = lines(os.path.join(series_dir, "starts.ndjson"))
    done = {row.get("number") for row in rows}
    unfinished = [start for start in starts if start.get("number") not in done]
    return {**header, "status": "interrupted", "stop_reason": "no summary was written",
            "programs_unchanged": None, "rows": rows, "unreadable_rows": bad,
            "unfinished": unfinished[0] if unfinished else None}


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    for name in ("--series", "--mac", "--out"):
        parser.add_argument(name, required=True)
    arguments = parser.parse_args()
    series_dir = os.path.abspath(arguments.series)
    pilot = load(os.path.join(series_dir, "pilot.json"))
    if not isinstance(pilot, dict) or not isinstance(pilot.get("rows"), list):
        pilot = interrupted(series_dir)
    if pilot is None:
        print(f"pilot-final: {series_dir} holds neither pilot.json nor series.json", file=sys.stderr)
        return 2
    mac_lines, mac_bad = lines(os.path.join(arguments.mac, "host-mac.ndjson"))
    lab_lines, lab_bad = lines(os.path.join(series_dir, "host-lab.ndjson"))
    mac, lab = timed(mac_lines), timed(lab_lines)
    rows = pilot["rows"]
    records = [row_record(row, mac, lab, os.path.join(arguments.mac, "clock")) for row in rows]
    rates = pilot.get("rates") or []
    cells = [cell_record(rate, configuration, rows, records) for rate in rates for configuration in ("I1", "I2")]
    rules, unchanged = acceptance(pilot, rows, records, cells, arguments.mac, series_dir)
    steal = [counters[0] for counters in (cpu_counters(sample) for _, sample in lab) if counters]
    result = {
        "schema": "agentforge.lab.pilot_final", "schema_version": "1.0", "purpose": pilot.get("purpose"),
        "status": pilot.get("status"), "stop_reason": pilot.get("stop_reason"),
        "unfinished": pilot.get("unfinished"), "series": os.path.basename(series_dir),
        "commit": pilot.get("commit"), "method": METHOD, "rows": records, "cells": cells,
        "latency_threshold_proposal": latency_proposal(cells, rates),
        "host_samples": {"mac": len(mac), "lab": len(lab), "unreadable": mac_bad + lab_bad,
                         "guest_steal": None if not steal else
                         "0; this hypervisor may not report it" if set(steal) == {0} else "reported"},
        "toolchain_unchanged": unchanged, "acceptance": rules, "usable": all(rule["met"] for rule in rules),
        "note": "A rehearsal never counts as a pilot repetition." if pilot.get("purpose") != "pilot" else
                "Pilot repetitions are never pooled into the capacity curves."}
    with open(arguments.out + ".tmp", "w", encoding="utf-8") as file:
        json.dump(result, file, indent=1)
        file.write("\n")
    os.replace(arguments.out + ".tmp", arguments.out)
    print(f"[pilot-final] {result['purpose']}, {result['status']}, {len(rows)} repetitions, "
          f"{sum(record['counted'] for record in records)} counted; usable: {result['usable']}")
    for entry in rules:
        print(f"[pilot-final] {'met    ' if entry['met'] else 'NOT MET'} {entry['rule']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
