#!/usr/bin/env python3
"""The final record of the repeated measurement (h0-repeat.py), on the Mac. Reads files only.

  h0-repeat-final.py --series DIR --mac DIR --out FILE

Both hosts are judged a second time for every run, from the complete files, by the pilot's code and limits, the
Mac's times converted to the lab's clock; a reason that one of the two judgements found stays. The answer is then
worked out again by the rules of h0-repeat.py. There is no answer when a start condition did not hold, when the
toolchain, the installed packages or the programs changed, or when the copy is not verified ("checks"). H-0 stands
on its own line, with its conditions: no figure here is an improvement over it. Every attempt is in the record.

Exit status: 0 the record was written, whatever it says; 2 usage, or a series that cannot be read.
"""

import argparse
import importlib.util
import json
import pathlib
import sys

HERE = pathlib.Path(__file__).resolve().parent


def module(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), HERE / f"{name}.py")
    loaded = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(loaded)
    return loaded


repeat = module("h0-repeat")
pilot = module("pilot-final")
H0 = {"run": "20261208T163903Z-file-net-capacity", "commit": repeat.CODE["A"][0], "build": "debug", "runs": 1,
      "numbered": 600042, "accepted": 243607, "conditions": "on battery, probably in Low Power Mode, while the Mac "
      "was building other things", "note": "Not compared: the difference to A shows the surroundings, not the code."}


def second_look(rows, mac, lab, clock_dir):
    result = []
    for row in rows:
        limited, why, figures = pilot.host_figures(row, mac, lab, pilot.clock_offsets(clock_dir, row.get("number")))
        reasons = row["reasons"] + (["host_limited"] if limited and "host_limited" not in row["reasons"] else [])
        result.append({**row, "reasons": reasons, "result": "invalid" if reasons else "valid", "first": row["result"],
                       "host_second": {"limited": limited, "reasons": why, "figures": figures}})
    return result


def series_checks(mac, unchanged):
    """What must hold for the whole series before its pairs may give an answer; a missing record does not hold."""
    load, member = repeat.load, repeat.member
    conditions, transfer = load(mac / "conditions.json"), load(mac / "transfer.json")
    entries = member(conditions, "checks") or []
    failed = [entry.get("name") for entry in entries if entry.get("ok") is not True]
    quiet = member(conditions, "quiet", "ok")
    same = member(load(mac / "toolchain-verdict.json"), "unchanged")
    packages = [member(load(mac / f"toolchain-{when}.json"), "dpkg_history", "last_entry")
                for when in ("before", "after")]
    verified = member(transfer, "mac", "verified")
    return [
        {"rule": "every start condition held", "met": bool(entries) and not failed and quiet is True,
         "value": {"checks": len(entries), "failed": failed, "quiet": quiet}},
        {"rule": "the toolchain and the installed packages did not change",
         "met": same is True and packages[0] is not None and packages[0] == packages[1],
         "value": {"build_inputs_unchanged": same, "last_package_change": packages}},
        {"rule": "the programs did not change", "met": unchanged is True, "value": unchanged},
        {"rule": "the copy is verified", "met": verified is True,
         "value": {"copy_verified": verified, "manifest_sha256": member(transfer, "mac", "manifest_sha256")}}]


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    for name in ("series", "mac", "out"):
        parser.add_argument(f"--{name}", required=True, type=pathlib.Path)
    arguments = parser.parse_args()
    summary = repeat.load(arguments.series / "h0-repeat.json")
    header = summary or repeat.load(arguments.series / "series.json")
    try:
        rows, cut_off = pilot.lines(arguments.series / "rows.ndjson")
        mac = pilot.timed(pilot.lines(arguments.mac / "host-mac.ndjson")[0])
        lab = pilot.timed(pilot.lines(arguments.series / "host-lab.ndjson")[0])
        if header is None:
            raise ValueError("no summary and no header")
        judged = second_look(rows, mac, lab, arguments.mac / "clock")
        answers = {build: repeat.answer(judged, build) for build in repeat.BUILDS}
    except (OSError, ValueError, KeyError, TypeError) as error:
        print(f"h0-repeat-final: the series cannot be read: {error}", file=sys.stderr)
        return 2
    record = {"schema": "agentforge.lab.h0_repeat_final", "schema_version": "1.0", "series": arguments.series.name,
              "commit": header.get("commit"), "status": summary["status"] if summary else "interrupted",
              "stop_reason": summary.get("stop_reason") if summary else None, "rules": header.get("rules"),
              "programs_unchanged": summary.get("programs_unchanged") if summary else None,
              "programs": header.get("programs_start"), "answers": answers, "h0": H0,
              "unreadable_rows": cut_off,
              "checks": series_checks(arguments.mac, summary.get("programs_unchanged") if summary else None),
              "changed_runs": [row["number"] for row in judged if row["result"] != row["first"]], "runs": judged}
    if not_met := [each["rule"] for each in record["checks"] if not each["met"]]:
        for each in answers.values():
            each.update(verdict=None, text="no answer; not shown: " + "; ".join(not_met))
    arguments.out.write_text(json.dumps(record, indent=1) + "\n", encoding="utf-8")
    for build, found in answers.items():
        print(f"{build}: {found['verdict'] or 'no verdict'}; {found['text']}")
        for value in found["values"]:
            print(f"  pair {value['pair']}: A {value['share_A']:.1%}, B {value['share_B']:.1%}, "
                  f"B against A {value['change']:+.1%}")
    print(f"8 December, one run, other conditions, not compared: {H0['accepted'] / H0['numbered']:.1%}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
