#!/usr/bin/env python3
"""The final record of a baseline series, on the Mac (1D-P.3, part 1;
docs/evidence/phase-1d-p/baseline-preregistration.md). Reads files only; Python 3 standard library.

  baseline-final.py --series DIR --mac DIR --out FILE

--series is the copied series directory, beside the copied run directories; --mac is the directory of
baseline-start.py (host-mac.ndjson, conditions.json, transfer.json, the toolchain records, clock/). A series
without baseline.json is read from series.json and rows.ndjson; its status is "interrupted".

Every run is judged a second time, from the complete files: both hosts by the pilot's code and limits, and the
Mac's own clock judgement. The stricter answer counts: a reason that one of the two found stays. The states of
all points are then worked out again by baseline-rules.py; "first" beside "state" is the one the series ran by,
and "changed_points" names every point whose answer differs. Nothing is run again, nothing is dropped: every
try is in "runs" with its reasons.

A value that is missing is null and never meets a rule. Figures are over the valid runs of a point. An
incomplete point has its runs here and no judgement.

Exit status: 0 the record was written, whatever it says; 2 usage, or a series that cannot be read.
"""

import argparse
import importlib.util
import json
import os
import pathlib
import statistics
import sys

HERE = pathlib.Path(__file__).resolve().parent


def module(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), HERE / f"{name}.py")
    loaded = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(loaded)
    return loaded


pilot = module("pilot-final")
rules = module("baseline-rules")
member, integer, load = pilot.member, pilot.integer, pilot.load

METHOD = {
    "percentiles": "nearest rank",
    "cv": "sample standard deviation (n - 1) / mean over the valid runs",
    "spread": "(largest - smallest) / median over the valid runs",
    "cpu_share": "CPU time between the first and the last CPU reading / the time between them, in points of one "
                 "core (100 is one whole core); for information",
    "second_judgement": "every run again from the complete files; a reason found by either judgement counts",
    "p99": "for information only",
    "receiver": "the busiest thread of the test receiver from the start to the end of the load; at 90 % of one "
                "core or more, or when unknown, the receiver may be what limited the run"}
LATENCY = [(name, point) for name in pilot.LATENCIES for point in ("p50", "p95", "p99")]


def cpu_share(row, nanoseconds):
    first, last = (integer(member(row, "window", name, "monotonic_ns")) for name in ("cpu_start", "cpu_end"))
    if None in (first, last, nanoseconds) or last <= first:
        return None
    return 100 * nanoseconds / (last - first)


def second_look(row, mac, lab, mac_dir):
    """(the row with the reasons of both judgements, what the second one found)"""
    clock_dir = os.path.join(mac_dir, "clock")
    limited, why, figures = pilot.host_figures(row, mac, lab, pilot.clock_offsets(clock_dir, row.get("number")))
    clock = member(load(os.path.join(clock_dir, f"{row.get('number')}-judge.json")), "verdict")
    found = [name for name, holds in (("clock_guard", clock != "PASS"), ("host_limited", limited)) if holds]
    reasons = row["reasons"] + [name for name in found if name not in row["reasons"]]
    return {**row, "reasons": reasons}, {"reasons": found, "added": reasons[len(row["reasons"]):],
                                         "host_reasons": why, "host_figures": figures, "clock": clock}


def run_record(first, row, look):
    planned, done = integer(member(row, "control", "planned")), integer(member(row, "control", "operations"))
    elapsed = integer(row.get("workload_elapsed_ns"))
    return {
        **{name: row.get(name) for name in ("number", "block", "configuration", "rate", "opens", "loop", "run_dir",
                                            "step_exit", "class", "reasons", "figures")},
        "result": rules.kind(row), "first_result": rules.kind(first), "second_judgement": look,
        "class_reasons": member(row, "classification", "reasons"),
        "counters": member(row, "classification", "counters"),
        "failing_checks": member(row, "checks", "failing_lines"),
        "host_first": row.get("host_judgement"), "pacing": row.get("pacing"),
        "load_duration_s": None if elapsed is None else elapsed / 1e9,
        "loader_cpu_share": cpu_share(row, member(row, "figures", "loader_cpu")),
        "receiver_cpu_share": cpu_share(row, member(row, "figures", "receiver_cpu")),
        "latency": {name: member(row, "delivery", "latency", name) for name in pilot.LATENCIES}
        if row["configuration"] == "I2" else None,
        "receiver_limit": row.get("receiver_limit"), "counter_check": row.get("counter_check"),
        "cause_test": row.get("cause_test"),
        "loader_threads": member(row, "loader_cpu", "threads") or [],
        "control_share": done / planned if planned and done is not None else None,
        "queue_high_watermark": member(row, "health_figures", "queue", "high_watermark"),
        "time_at_capacity_ms": member(row, "health_figures", "time_at_capacity", "time_at_capacity_ms"),
        "free_bytes_before": row.get("free_bytes_before")}


def summary(values):
    known = bool(values) and None not in values
    several = known and len(values) > 1
    return {"runs": len(values), "mean": statistics.mean(values) if known else None,
            "sd": statistics.stdev(values) if several else None, "cv": rules.cv(values) if several else None,
            "spread": rules.spread(values) if several else None}


def point_figures(records, configuration):
    """Over the valid runs of one point."""
    result = {name: summary([record["figures"][name] for record in records]) for name in rules.CV_FIGURES
              if name != "receiver_cpu" or configuration == "I2"}
    result["loader_cpu_share"] = summary([record["loader_cpu_share"] for record in records])
    if configuration == "I2":
        result["receiver_cpu_share"] = summary([record["receiver_cpu_share"] for record in records])
        for name, percentile in LATENCY:
            result[f"{name}_{percentile}"] = summary([integer(member(record["latency"], name, percentile))
                                                      for record in records])
    return result


def limited_by_receiver(records):
    """True, False, or None when a run does not say; None is read as "possibly"."""
    answers = [member(record["receiver_limit"], "limited_by_receiver") for record in records]
    return True if True in answers else None if None in answers or not answers else False


def burst_text(point):
    if point["state"] != "measured":
        return point["state"]
    if point["class"] == "loss_free":
        return f"no loss in {point['valid']} of {point['valid']} bursts of {point['opens']:,} opens"
    return f"loss in {point['lossy_tries']} of {point['valid']} bursts of {point['opens']:,} opens"


def point_records(series, first_rows, rows, records):
    now, before = (rules.table(series, entries) for entries in (rows, first_rows))
    names = ("rate", "opens", "configuration") + (("loop",) if "runs" in series else ())
    points, changed = [], []
    for point, first in zip(now["points"], before["points"]):
        own = [record for record in records if all(record[name] == point[name] for name in names)]
        valid = [record for record in own if record["result"] == "valid"]
        entry = {**point, "first": {name: first.get(name) for name in ("state", "class", "valid")},
                 "runs": [record["number"] for record in own], "figures": point_figures(valid, point["configuration"])}
        if point["configuration"] == "I2":
            entry["limited_by_receiver"] = limited_by_receiver(valid)
        entry["marked_by_the_pilot"] = (point["configuration"], point["rate"]) in PILOT_MARKED
        if point["opens"] is not None and "runs" not in series:
            entry["text"] = burst_text(point)
        if any(entry[name] != value for name, value in entry["first"].items() if name in entry):
            changed.append({name: point[name] for name in names})
        points.append(entry)
    forms = {form: {**result, "first_text": before["forms"][form]["text"]} for form, result in
             now.get("forms", {}).items()}
    if "I2" in forms:
        # An unknown share is read as "possibly": the text about I2 names these rates.
        forms["I2"]["limited_by_the_test_receiver"] = {
            str(entry["rate"]): "yes" if entry["limited_by_receiver"] else "possibly" for entry in points
            if entry["configuration"] == "I2" and entry["rate"] is not None and entry["valid"]
            and entry["limited_by_receiver"] is not False}
    return points, forms, now["unfinished"], changed


# The pilot's two marked groups keep their mark until its cause is known, whatever the baseline shows.
PILOT_MARKED = {("I2", 1000), ("I2", 2500)}
CAUSE_EQUAL, CAUSE_SLOWER, CAUSE_CV = 0.05, 1.10, 0.05
CAUSE_RUNS = 5
NOTHING = "says nothing: without the loop the lower rate does not need more"


def cause_test_record(series, records):
    """The answer of a cause test, with what was measured of the idle loop before its first run."""
    check = series.get("loop_check")
    result = {"loop_check": check, **cause_test(records)}
    if member(check, "takes_nothing") is not True:
        result.update(predictions=None, answer="not measured: it is not shown that the loop takes nothing from the "
                                               "other programs")
    return result


def cause_test(records):
    """The four predictions of the cause test, each on its own, with the numbers fixed in the pre-registration.
    The time of the calculation is the processor time of its later part, as the median of a run."""
    groups = {}
    for form in ("I1", "I2"):
        for rate in (1000, 2500):
            for loop in (False, True):
                groups[form, rate, loop] = [record for record in records if record["result"] == "valid" and (
                    record["configuration"], record["rate"], record["loop"]) == (form, rate, loop)]

    def medians(key, part):
        return [member(record, "cause_test", "calculation", "median_ns", part) for record in groups[key]]

    def loader(key):
        return [record["figures"]["loader_cpu"] for record in groups[key]]

    def by_thread(own, field):
        roles = sorted({thread["role"] for run in own for thread in run["loader_threads"]})
        return {role: summary([sum(thread[field] for thread in run["loader_threads"] if thread["role"] == role)
                               for run in own]) for role in roles}

    shown = [{"configuration": key[0], "rate": key[1], "loop": key[2], "runs": [run["number"] for run in own],
              "loader_cpu": summary(loader(key)),
              "calculation": {part: summary(medians(key, part)) for part in
                              ("first_cpu_ns", "first_elapsed_ns", "later_cpu_ns", "later_elapsed_ns")},
              # For information: neither of the two decides a prediction.
              "times_a_thread_went_to_sleep": by_thread(own, "slept"),
              "time_a_thread_waited_ns": by_thread(own, "wait_ns")}
             for key, own in groups.items()]
    result = {"groups": shown, "limits": {"equal": CAUSE_EQUAL, "slower": CAUSE_SLOWER, "cv": CAUSE_CV},
              "predictions": None, "answer": "incomplete: not judged"}
    if any(len(own) < CAUSE_RUNS or None in loader(key) or None in medians(key, "later_cpu_ns")
           or None in medians(key, "first_cpu_ns") for key, own in groups.items()):
        return result

    def slower(part):
        """At I1 1,000/s without the loop: against I1 2,500/s without it, and against itself with it."""
        here = statistics.median(medians(("I1", 1000, False), part))
        ratios = [here / statistics.median(medians(key, part)) for key in (("I1", 2500, False), ("I1", 1000, True))]
        return ratios, [ratio >= CAUSE_SLOWER for ratio in ratios]

    together = [value for key in groups if key[2] for value in medians(key, "later_cpu_ns")]
    equal = rules.spread(together)
    (later, later_slower), (first, first_slower) = slower("later_cpu_ns"), slower("first_cpu_ns")
    plain, means = ([statistics.mean(loader(("I1", rate, loop))) for rate in (1000, 2500)] for loop in (False, True))
    without, with_loop = (rules.cv(loader(("I2", 1000, loop))) for loop in (False, True))
    receiver = [rules.cv([record["figures"]["receiver_cpu"] for record in groups["I2", 1000, loop]])
                for loop in (False, True)]
    # The programs stand in other groups than in the pilot: its difference must be there without the loop.
    absent = plain[0] <= plain[1]
    second = ("as predicted" if all(later_slower)
              else "not separated: only the first part is slower" if all(first_slower) and not any(later_slower)
              else "not as predicted, not refuted" if any(later_slower + first_slower)
              else NOTHING if absent else "refuted: no slower cores")
    fourth = ("says nothing: below the limit without the loop too" if without < CAUSE_CV
              else "as predicted" if with_loop < CAUSE_CV else "not as predicted")
    third = (NOTHING if absent else "as predicted" if means[0] < means[1]
             else "refuted: idling is not the cause")
    predictions = [
        {"prediction": 1, "answer": "as predicted" if equal <= CAUSE_EQUAL else "not as predicted",
         "spread_with_the_loop": equal},
        {"prediction": 2, "answer": second, "later_part_ratios": later, "first_part_ratios": first},
        {"prediction": 3, "answer": third, "mean_loader_cpu_ns": means,
         "mean_loader_cpu_ns_without_the_loop": plain},
        {"prediction": 4, "answer": fourth, "cv_without_and_with_the_loop": [without, with_loop],
         "for_information_receiver_cv": receiver}]
    all_true = all(entry["answer"] == "as predicted" for entry in predictions)
    return {**result, "predictions": predictions, "answer": "supported, not proven" if all_true else "cause not known"}


def listed_files(series_dir):
    try:
        with open(os.path.join(series_dir, "MANIFEST.sha256"), encoding="utf-8") as file:
            return {line.rstrip("\n").split("  ", 1)[-1] for line in file}
    except OSError:
        return set()


def missing_files(records, series_dir):
    """What a valid run must have left and the checked copy does not hold."""
    listed, root, missing = listed_files(series_dir), os.path.dirname(series_dir), []
    for record in records:
        if record["result"] != "valid":
            continue
        names = ["capacity-step.json", "step-checks.json", "summary.json", "health.ndjson"]
        names += ["events.ndjson.gz", "event-file.json"] if record["configuration"] != "I1-null" else []
        names += ["lifecycle.ndjson", "latency.ndjson"] if record["configuration"] == "I2" else []
        run = os.path.basename(str(record["run_dir"]))
        missing += [f"{run}/{name}" for name in names
                    if f"{run}/{name}" not in listed or not os.path.isfile(os.path.join(root, run, name))]
    return missing


def series_checks(series, records, rows, unfinished, mac_dir, series_dir):
    """What must hold for the whole series, beside the rules for each run."""
    checks = []

    def check(text, met, value):
        checks.append({"rule": text, "met": bool(met), "value": value})

    check("the series is complete, after the second judgement too", series.get("status") == "complete" and not unfinished,
          {"status": series.get("status"), "unfinished": unfinished})
    conditions = load(os.path.join(mac_dir, "conditions.json"))
    entries = member(conditions, "checks") or []
    failed = [entry.get("name") for entry in entries if entry.get("ok") is not True]
    check("every start condition held", entries and not failed and member(conditions, "quiet", "ok") is True,
          {"checks": len(entries), "failed": failed, "quiet": member(conditions, "quiet", "ok")})
    verdict = load(os.path.join(mac_dir, "toolchain-verdict.json"))
    packages = [member(load(os.path.join(mac_dir, f"toolchain-{when}.json")), "dpkg_history", "last_entry")
                for when in ("before", "after")]
    check("the toolchain and the installed packages did not change", member(verdict, "unchanged") is True
          and packages[0] is not None and packages[0] == packages[1],
          {"build_inputs_unchanged": member(verdict, "unchanged"), "last_package_change": packages})
    check("the programs did not change", series.get("programs_unchanged") is True, series.get("programs_unchanged"))
    problems = pilot.not_fresh([row for row, record in zip(rows, records) if record["result"] == "valid"])
    check("every valid run had a fresh loader, collector and receiver", rows and not problems, {"not_shown": problems})
    transfer, missing = load(os.path.join(mac_dir, "transfer.json")), missing_files(records, series_dir)
    check("the records of every valid run are preserved with digests",
          member(transfer, "mac", "verified") is True and not missing,
          {"copy_verified": member(transfer, "mac", "verified"),
           "manifest_sha256": member(transfer, "mac", "manifest_sha256"), "missing": missing})
    return checks


def read_series(series_dir):
    series = load(os.path.join(series_dir, "baseline.json"))
    if isinstance(series, dict) and isinstance(series.get("rows"), list):
        return series
    header = load(os.path.join(series_dir, "series.json"))
    if not isinstance(header, dict):
        return None
    rows, bad = pilot.lines(os.path.join(series_dir, "rows.ndjson"))
    return {**header, "status": "interrupted", "stop_reason": "no summary was written", "programs_unchanged": None,
            "rows": rows, "unreadable_rows": bad}


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    for name in ("--series", "--mac", "--out"):
        parser.add_argument(name, required=True)
    arguments = parser.parse_args()
    series_dir = os.path.abspath(arguments.series)
    series = read_series(series_dir)
    if series is None:
        print(f"baseline-final: {series_dir} holds neither baseline.json nor series.json", file=sys.stderr)
        return 2
    mac_lines, mac_bad = pilot.lines(os.path.join(arguments.mac, "host-mac.ndjson"))
    lab_lines, lab_bad = pilot.lines(os.path.join(series_dir, "host-lab.ndjson"))
    mac, lab = pilot.timed(mac_lines), pilot.timed(lab_lines)
    first_rows = series["rows"]
    looked = [second_look(row, mac, lab, arguments.mac) for row in first_rows]
    rows = [row for row, _ in looked]
    records = [run_record(first, row, look) for first, (row, look) in zip(first_rows, looked)]
    points, forms, unfinished, changed = point_records(series["series"], first_rows, rows, records)
    checks = series_checks(series, records, rows, unfinished, arguments.mac, series_dir)
    counts = {kind: sum(record["result"] == kind for record in records)
              for kind in ("valid", "miss", "invalid", "failed", "disk")}
    result = {
        "schema": "agentforge.lab.baseline_final", "schema_version": "1.0", "purpose": series.get("purpose"),
        "status": series.get("status"), "stop_reason": series.get("stop_reason"),
        "series": os.path.basename(series_dir), "commit": series.get("commit"), "method": METHOD,
        "limits": {"cv": rules.CV_LIMIT, "spread": rules.SPREAD_LIMITS}, "tries": counts, "forms": forms,
        **({"cause_test": cause_test_record(series, records)} if series.get("purpose") == "cause-test" else {}),
        "points": points, "changed_points": changed, "unfinished": unfinished, "runs": records,
        "host_samples": {"mac": len(mac), "lab": len(lab), "unreadable": mac_bad + lab_bad}, "checks": checks,
        "usable": series.get("purpose") == "baseline" and all(entry["met"] for entry in checks),
        "note": "The baseline of part 1. Runs are never pooled with those of another day, of the pilot or of a "
                "trial." if series.get("purpose") == "baseline" else "Not a baseline: never part of its figures."}
    with open(arguments.out + ".tmp", "w", encoding="utf-8") as file:
        json.dump(result, file, indent=1)
        file.write("\n")
    os.replace(arguments.out + ".tmp", arguments.out)
    say = "[baseline-final]"
    print(f"{say} {result['purpose']}, {result['status']}; "
          + ", ".join(f"{count} {kind}" for kind, count in counts.items() if count))
    for form, answer in forms.items():
        print(f"{say} {form}: {answer['text']}")
        for rate, limited in answer.get("limited_by_the_test_receiver", {}).items():
            print(f"{say} {form} at {rate}/s: limited by the test receiver: {limited}")
    for entry in points:
        if "text" in entry:
            print(f"{say} {entry['configuration']} burst: {entry['text']}")
    if "cause_test" in result:
        for entry in result["cause_test"]["predictions"] or []:
            print(f"{say} prediction {entry['prediction']}: {entry['answer']}")
        print(f"{say} cause test: {result['cause_test']['answer']}")
    for entry in checks:
        print(f"{say} {'met    ' if entry['met'] else 'NOT MET'} {entry['rule']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
