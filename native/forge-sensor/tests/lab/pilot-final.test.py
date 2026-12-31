#!/usr/bin/env python3
"""Tests of pilot-final.py (1D-P): one class per scenario of pilot-final.test.sh.

A made-up pilot of 30 repetitions of one minute, in files as pilot-start.py leaves them; each test
changes one thing. The expected figures are written out, not computed with the program's functions.
"""

import copy
import datetime
import importlib.util
import json
import pathlib
import shutil
import subprocess
import sys
import tempfile
import unittest

HERE = pathlib.Path(__file__).resolve().parent
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location("pilot_final", HERE / "pilot-final.py")
final = importlib.util.module_from_spec(spec)
spec.loader.exec_module(final)

RATES = (1000, 2500, 6000)
BEGIN = datetime.datetime(2026, 1, 5, 10, 0, tzinfo=datetime.timezone.utc)


def utc(at):
    return (BEGIN + datetime.timedelta(seconds=at)).strftime("%Y-%m-%dT%H:%M:%S.%f000Z")


def repetition(number, round_, rate, configuration):
    """Repetition n runs from 100 n - 80 to 100 n - 15 s; the Mac answers 5 s before and after."""
    begin = 100 * number - 80
    row = {"number": number, "purpose": "pilot", "round": str(round_), "rate": rate, "configuration": configuration,
           "run_dir": f"/home/x/agentforge-lab-runs/run-{number}", "step_exit": 0, "result": "valid",
           "invalid_reasons": [], "classification": {"class": "loss_free", "reasons": []}, "pacing": {"met": True},
           "clock_guard": {"verdict": "pass", "before": {"utc": utc(begin - 5)}, "after": {"utc": utc(begin + 70)}},
           "window": {name: {"utc": utc(begin + at), "monotonic_ns": "1"} for name, at in (
               ("cpu_start", 0), ("load_start", 1), ("load_end", 61), ("drain_end", 65), ("cpu_end", 63))},
           "workload_elapsed_ns": 60_000_000_000, "records_accepted_by_sink": str(60 * rate),
           "loader_cpu": {"pid": 100 + number, "start_time": 5000 + number, "process_ns": 1_000_000_000,
                          "threads": [{"role": "main", "ns": 100}, {"role": "producer", "ns": 200}]},
           "receiver_cpu": None, "control": {"planned": 600, "operations": 600},
           "health_figures": {"queue": {"high_watermark": "7"}, "time_at_capacity": {"time_at_capacity_ms": 0}},
           "losses": [{"stage": "queue", "category": "exact", "count": "0", "source": "pipeline.queue_dropped"}]}
    if configuration == "I2":
        row["receiver_cpu"] = {"ns": 500_000_000}
        row["delivery"] = {"receiver_events": str(60 * rate), "collector_certificate_sha256": f"{number:064x}",
                           "receiver_recovered_entries": 0, "first_sequence": "1",
                           "stream": {"stream_nonce": f"{number:032x}"},
                           "latency": {name: {"unit": "ns", "samples": 300, "p50": 2_000_000, "p95": 4_000_000,
                                              "max": 9_000_000, "p99": 8_000_000, "p99_use": "for information only"}
                                       for name in ("send_to_ack", "append_to_ack")}}
    return row


def mac_sample(at):
    return {"utc": utc(at), "power": "AC", "low_power_mode": 0, "heat_warning": False, "pressure_level": 1,
            "sleep_time": 0, "wake_time": 0, "listed_programs": [], "cpu_others_percent": 60.0}


def lab_sample(at):
    # Two processors at 100 ticks per second.
    return {"utc": utc(at), "cpu": f"cpu  {150 * at + 1000} 0 0 {50 * at + 1000} 0 0 0 0 0 0", "loadavg": "1 1 1",
            "pressure": {"cpu": "", "io": "", "memory": "some avg10=0.00 avg60=0.00 avg300=0.00 total=9\n"
                                                        "full avg10=0.00 avg60=0.00 avg300=0.00 total=5"}}


def snapshot(ahead_ms):
    """As clock-guard.py leaves it: the lab's clock read in the middle of 0.2 ms between two readings of the Mac's."""
    return {"mac_before": {"wall_ns": "1767607200000000000"}, "mac_after": {"wall_ns": "1767607200000200000"},
            "guest": {"realtime_ns": str(1767607200000100000 + ahead_ms * 1_000_000)}}


class Pilot(unittest.TestCase):
    def setUp(self):
        self.root = pathlib.Path(tempfile.mkdtemp(prefix="pilot-final-test."))
        self.addCleanup(shutil.rmtree, self.root)
        order = [(round_, rate, configuration) for round_ in range(1, 6) for rate in RATES
                 for configuration in ("I1", "I2")]
        self.rows = [repetition(number, *entry) for number, entry in enumerate(order, 1)]
        self.mac = [mac_sample(at) for at in range(0, 3021, 10)]
        self.lab = [lab_sample(at) for at in range(0, 3021, 10)]
        self.pilot = {"schema_version": "1.1", "purpose": "pilot", "status": "complete", "stop_reason": None,
                      "commit": "c" * 40, "rates": list(RATES), "programs_unchanged": True, "unfinished": None}
        self.conditions = {"checks": [{"name": "one", "ok": True}], "quiet": {"ok": True}}
        self.transfer = {"mac": {"verified": True, "manifest_sha256": "d" * 64}}
        self.toolchain = {when: {"dpkg_history": {"last_entry": "2026-01-01 status installed x"}}
                          for when in ("before", "after")}
        self.verdict = {"unchanged": True}
        self.judges = {row["number"]: "PASS" for row in self.rows}
        self.ahead = {row["number"]: (0, 0) for row in self.rows}  # the lab's clock, in ms, before and after each run
        self.leave_out = set()
        self.summary = True

    def row(self, rate, configuration, nth=0):
        return [row for row in self.rows if (row["rate"], row["configuration"]) == (rate, configuration)][nth]

    def result(self):
        mac, series = self.root / "mac", self.root / "mac" / "lab" / "20260105T100000Z-capacity-pilot"
        shutil.rmtree(mac, ignore_errors=True)
        (mac / "clock").mkdir(parents=True)
        series.mkdir(parents=True)
        listed = []
        for row in self.rows:
            run = series.parent / f"run-{row['number']}"
            run.mkdir()
            for name in final.RAW[row["configuration"]]:
                (run / name).write_text("x")
                if f"{run.name}/{name}" not in self.leave_out:
                    listed.append(f"{'0' * 64}  {run.name}/{name}\n")
        (series / "MANIFEST.sha256").write_text("".join(listed))
        if self.summary:
            (series / "pilot.json").write_text(json.dumps({**self.pilot, "rows": self.rows}))
        header = {name: value for name, value in self.pilot.items() if name in ("purpose", "commit", "rates")}
        (series / "series.json").write_text(json.dumps(header))
        lines = {series / "rows.ndjson": self.rows, series / "host-lab.ndjson": self.lab, mac / "host-mac.ndjson": self.mac,
                 series / "starts.ndjson": [{"number": row["number"]} for row in self.rows] + [
                     {"number": len(self.rows) + 1, "round": "2", "rate": 1000, "configuration": "I1"}]}
        for path, values in lines.items():
            path.write_text("".join(json.dumps(value) + "\n" for value in values))
        for number, verdict in self.judges.items():
            (mac / "clock" / f"{number}-judge.json").write_text(json.dumps({"verdict": verdict}))
        for number, both in self.ahead.items():
            for phase, ahead in zip(("before", "after"), both):
                if ahead is not None:
                    (mac / "clock" / f"{number}-{phase}.json").write_text(json.dumps(snapshot(ahead)))
        for name, value in (("conditions", self.conditions), ("transfer", self.transfer), ("toolchain-verdict", self.verdict),
                            ("toolchain-before", self.toolchain["before"]), ("toolchain-after", self.toolchain["after"])):
            (mac / f"{name}.json").write_text(json.dumps(value))
        done = subprocess.run([sys.executable, "-I", str(HERE / "pilot-final.py"), "--series", str(series), "--mac",
                               str(mac), "--out", str(mac / "pilot-final.json")], capture_output=True, text=True, check=False)
        self.assertEqual((done.returncode, done.stderr), (0, ""))
        return json.loads((mac / "pilot-final.json").read_text())

    def cell(self, result, rate, configuration):
        return [cell for cell in result["cells"] if (cell["rate"], cell["configuration"]) == (rate, configuration)][0]

    def not_met(self, result):
        self.assertEqual(result["usable"], all(rule["met"] for rule in result["acceptance"]))
        return [rule["rule"] for rule in result["acceptance"] if not rule["met"]]


class GoodPilot(Pilot):
    def test_usable(self):
        result = self.result()
        self.assertEqual(self.not_met(result), [])
        self.assertTrue(result["usable"])
        self.assertEqual((result["purpose"], result["status"], len(result["rows"]), len(result["cells"])),
                         ("pilot", "complete", 30, 6))
        self.assertEqual(len(result["acceptance"]), 10)
        self.assertTrue(all(row["counted"] and not row["host_limited_reasons"] for row in result["rows"]))
        self.assertEqual([row["throughput_per_second"] for row in result["rows"][:3]], [1000.0, 1000.0, 2500.0])
        self.assertEqual(result["rows"][0]["losses"], self.rows[0]["losses"])
        self.assertEqual(result["host_samples"]["guest_steal"], "0; this hypervisor may not report it")
        cell = self.cell(result, 1000, "I2")
        self.assertEqual((cell["repetitions"], cell["valid"], cell["counted"], cell["generator_limited"]), (5, 5, 5, False))
        self.assertEqual(cell["cv"], {"throughput": 0, "loader_cpu_total": 0, "receiver_cpu_total": 0})
        self.assertEqual(result["rows"][1]["latency"]["send_to_ack"]["p99_use"], "for information only")

    def test_missing_files_never_meet_a_rule(self):
        self.conditions, self.transfer, self.verdict = {}, {}, {}
        self.toolchain = {"before": {}, "after": {}}
        self.judges = {}
        self.pilot["programs_unchanged"] = None
        self.mac = self.lab = []
        for row in self.rows:
            for name in ("control", "loader_cpu", "delivery"):
                row[name] = None
        result = self.result()
        self.assertEqual(len(self.not_met(result)), 8)
        self.assertEqual([rule["rule"].split(" the harness")[0] for rule in result["acceptance"] if rule["met"]],
                         ["the series is complete", "every repetition passed"])

    def test_rehearsal(self):
        self.pilot["purpose"] = "rehearsal"
        self.rows = self.rows[:12]
        result = self.result()
        self.assertEqual(result["purpose"], "rehearsal")
        self.assertEqual(len(self.not_met(result)), 1)
        self.assertIn("at least 4", self.not_met(result)[0])
        self.assertIn("never counts", result["note"])


class HostLimited(Pilot):
    """Repetition 3 runs from 220 to 285 s."""

    def reasons(self, only=3):
        result = self.result()
        self.assertEqual([row["number"] for row in result["rows"] if row["host_limited"]], [only] if only else [])
        self.assertEqual([row["number"] for row in result["rows"] if not row["counted"]], [only] if only else [])
        return [(reason["rule"], reason["what"]) for reason in result["rows"][2]["host_limited_reasons"]]

    def at(self, samples, at):
        return next(sample for sample in samples if sample["utc"] == utc(at))

    def test_states_of_the_mac(self):
        for name, rule, value in (("power", 1, "battery"), ("low_power_mode", 1, 1), ("heat_warning", 1, True),
                                  ("pressure_level", 1, 2), ("listed_programs", 2, ["Safari"]),
                                  ("cpu_others_percent", 5, 200.1)):
            for wrong in (value, None):
                kept = copy.deepcopy(self.mac)
                self.at(self.mac, 250)[name] = wrong
                with self.subTest(name=name, value=wrong):
                    self.assertEqual(self.reasons(), [(rule, name)])
                self.mac = kept
        self.at(self.mac, 250)["cpu_others_percent"] = 200
        self.assertEqual(self.reasons(None), [])
        # Outside the window a state does not count; the CPU of the first sample after it does.
        self.at(self.mac, 290)["pressure_level"] = 2
        self.at(self.mac, 300)["cpu_others_percent"] = 900.0
        self.assertEqual(self.reasons(None), [])
        self.at(self.mac, 290)["cpu_others_percent"] = 900.0
        self.assertEqual(self.reasons(), [(5, "cpu_others_percent")])

    def test_sleep(self):
        for sample in self.mac:
            if sample["utc"] >= utc(250):
                sample["wake_time"] = 1767607450
        self.assertEqual(self.reasons(), [(1, "wake_time")])
        # Never read is not the same as unchanged.
        self.mac = [mac_sample(at) for at in range(0, 3021, 10)]
        for sample in self.mac:
            if utc(210) <= sample["utc"] <= utc(290):
                sample["sleep_time"] = None
        self.assertEqual(self.reasons(), [(1, "sleep_time")])

    def test_gaps(self):
        whole = {"mac": self.mac, "lab": self.lab}
        for host, samples in whole.items():
            for gone, expected in (((250,), 20.0), ((250, 260), 30.0), ((220, 230, 240), 30.0), ((270, 280), 25.0)):
                setattr(self, host, [sample for sample in samples if sample["utc"] not in [utc(at) for at in gone]])
                with self.subTest(host=host, gone=gone):
                    if expected == 20.0:
                        self.assertEqual(self.reasons(None), [])
                    else:
                        self.assertEqual(self.reasons(), [(3, "time without a sample")])
            setattr(self, host, samples)

    def test_no_sample_in_a_short_window(self):
        for name, at in (("cpu_start", 221), ("drain_end", 229), ("cpu_end", 228)):
            self.rows[2]["window"][name]["utc"] = utc(at)
        self.assertEqual(self.reasons(), [(3, "time without a sample")] * 2)

    def burst(self, ahead_ms, sample_ms):
        """Repetition 3 as a burst of 3.3 s from 224 s on in the lab's time, with one sample of each host inside it:
        the Mac's sample_ms after its beginning. The Mac's clock shows ahead_ms less, in its answers too."""
        def mac_time(at_ms):
            return utc((at_ms - ahead_ms) / 1000)
        self.ahead[3] = (ahead_ms, ahead_ms)
        for name, at in (("cpu_start", 224), ("cpu_end", 226.2), ("drain_end", 227.3)):
            self.rows[2]["window"][name]["utc"] = utc(at)
        for phase, at_ms in (("before", 223_100), ("after", 228_900)):
            self.rows[2]["clock_guard"][phase]["utc"] = mac_time(at_ms)
        self.lab = [lab_sample(at) for at in range(0, 3021, 10)] + [lab_sample(225)]
        self.mac = [mac_sample(at) for at in range(0, 3021, 10)]
        if sample_ms is not None:
            self.mac.append({**mac_sample(0), "utc": mac_time(224_000 + sample_ms)})

    def test_a_burst_with_the_lab_ahead_or_behind(self):
        # 184 ms ahead, a sample 24 ms after the beginning: run 4 of the short pass of 31 December 2026.
        for ahead_ms, sample_ms in ((0, 24), (184, 24), (450, 24), (900, 24), (-184, 24), (-184, 3200), (-900, 3200)):
            with self.subTest(ahead_ms=ahead_ms, sample_ms=sample_ms):
                self.burst(ahead_ms, sample_ms)
                self.assertEqual(self.reasons(None), [])
                self.assertEqual(self.result()["rows"][2]["host_figures"]["lab_ahead_s"], [ahead_ms / 1000] * 2)

    def test_a_burst_without_a_sample(self):
        # None at all, or one that only looks as if it were inside: without the difference it would count.
        for ahead_ms, sample_ms in ((0, None), (184, None), (-184, None), (0, -20), (0, 3320), (-184, -20), (-900, -20),
                                    (184, 3320), (900, 3320)):
            with self.subTest(ahead_ms=ahead_ms, sample_ms=sample_ms):
                self.burst(ahead_ms, sample_ms)
                self.assertEqual(self.reasons(), [(3, "time without a sample")])

    def test_a_disturbed_burst(self):
        self.burst(184, 24)
        self.mac[-1]["power"] = "battery"
        self.assertEqual(self.reasons(), [(1, "power")])

    def test_a_state_at_the_edge_of_the_window(self):
        # On battery 100 ms before the end or after it, in the lab's time; on the Mac's clock it looks the other way.
        for ahead_ms, sample_ms, reasons in ((-184, 3200, [(1, "power")]), (184, 3400, []),
                                             (184, 100, [(1, "power")]), (-184, -100, [])):
            self.burst(ahead_ms, 1000)
            self.mac.append({**self.mac[-1], "utc": utc((224_000 + sample_ms - ahead_ms) / 1000), "power": "battery"})
            with self.subTest(ahead_ms=ahead_ms, sample_ms=sample_ms):
                self.assertEqual(self.reasons(3 if reasons else None), reasons)

    def test_the_clocks_moved_during_a_run(self):
        # The sample is inside with one of the two differences only: not shown to be inside.
        self.burst(184, 24)
        for both in ((184, 100), (100, 184)):
            self.ahead[3] = both
            self.assertEqual(self.reasons(), [(3, "time without a sample")])
        self.burst(184, 500)
        for both in ((184, 100), (100, 184)):
            self.ahead[3] = both
            self.assertEqual(self.reasons(None), [])

    def test_the_difference_is_not_known(self):
        for both in ((None, 0), (0, None), (None, None)):
            self.ahead[3] = both
            with self.subTest(both=both):
                self.assertEqual(self.reasons(), [(3, "difference between the clocks")])
        good = snapshot(184)
        for bad in ({}, [], {**good, "guest": {}}, {**good, "mac_before": {}}, {**good, "mac_after": {}},
                    {**good, "mac_after": {"wall_ns": "1767607199000000000"}}):
            (self.root / "7-before.json").write_text(json.dumps(good))
            (self.root / "7-after.json").write_text(json.dumps(bad))
            self.assertEqual(final.clock_offsets(self.root, 7), [0.184, None], bad)

    def test_the_answers_enclose_the_window_in_the_same_time(self):
        # The answers come 5 s before the window and 5 s after it. Less than that is enclosed, more is not.
        outside = [(3, "window outside the Mac's two clock answers")]
        for ahead_ms, reasons in ((4900, []), (-4900, []), (5100, outside), (-5100, outside)):
            self.ahead[3] = (ahead_ms, ahead_ms)
            with self.subTest(ahead_ms=ahead_ms):
                self.assertEqual(self.reasons(3 if reasons else None), reasons)

    def test_steal(self):
        # 13 000 ticks from the sample at 210 or 220 to the one at 290: 1 % is 160 of 16 000.
        for ticks, reasons in ((150, []), (170, [(4, "steal_share")])):
            self.lab = [lab_sample(at) for at in range(0, 3021, 10)]
            for sample in self.lab:
                if sample["utc"] >= utc(250):
                    fields = sample["cpu"].split()
                    fields[1], fields[8] = str(int(fields[1]) - ticks), str(ticks)
                    sample["cpu"] = " ".join(fields)
            with self.subTest(ticks=ticks):
                self.assertEqual(self.reasons(3 if reasons else None), reasons)
        self.assertEqual(self.result()["host_samples"]["guest_steal"], "reported")

    def test_steal_goes_back(self):
        # A counter that falls is not read as "no steal".
        self.lab = [lab_sample(at) for at in range(0, 3021, 10)]
        for sample in self.lab:
            fields = sample["cpu"].split()
            fields[8] = "40" if sample["utc"] < utc(250) else "30"
            sample["cpu"] = " ".join(fields)
        self.assertEqual(self.reasons(), [(4, "steal_share")])
        self.assertIsNone(self.result()["rows"][2]["host_figures"]["steal_share"])

    def test_counters_stand_still(self):
        for sample in self.lab:
            if utc(210) <= sample["utc"] <= utc(290):
                sample["cpu"] = lab_sample(210)["cpu"]
        self.assertEqual(self.reasons(), [(4, "steal_share")])

    def test_memory_full(self):
        for microseconds, reasons in ((640_000, []), (660_000, [(6, "memory_full_share_of_window")])):
            self.lab = [lab_sample(at) for at in range(0, 3021, 10)]
            for sample in self.lab:
                if sample["utc"] >= utc(250):
                    sample["pressure"]["memory"] = sample["pressure"]["memory"].replace("total=5", f"total={5 + microseconds}")
            with self.subTest(microseconds=microseconds):
                self.assertEqual(self.reasons(3 if reasons else None), reasons)

    def test_unknown_counters(self):
        self.at(self.lab, 210)["cpu"] = None
        self.at(self.lab, 210)["pressure"]["memory"] = None
        self.assertEqual(self.reasons(), [(4, "steal_share"), (6, "memory_full_share_of_window")])

    def test_window(self):
        self.rows[2]["window"]["drain_end"] = None
        self.assertEqual(self.reasons(), [(3, "window")])
        self.rows[2] = repetition(3, 1, 2500, "I1")
        self.rows[2]["clock_guard"]["after"]["utc"] = utc(284)
        self.assertEqual(self.reasons(), [(3, "window outside the Mac's two clock answers")])


class Cells(Pilot):
    def test_variation(self):
        for nth, (events, loader, receiver, p50) in enumerate((
                (60_000, 100, 10, 200), (60_600, 110, 10, 210), (59_400, 90, 10, 190), (60_000, 100, 10, 200),
                (60_000, 100, 10, 230))):
            row = self.row(1000, "I2", nth)
            row["delivery"]["receiver_events"] = str(events)
            row["records_accepted_by_sink"] = "1"  # never the figure of I2
            row["loader_cpu"]["process_ns"], row["receiver_cpu"]["ns"] = loader, receiver
            row["delivery"]["latency"]["send_to_ack"]["p50"] = p50
        result = self.result()
        cell = self.cell(result, 1000, "I2")
        # Rates 1000, 1010, 990, 1000, 1000: deviation sqrt(200 / 4); CPU: sqrt(200 / 4) of 100.
        self.assertAlmostEqual(cell["cv"]["throughput"], 0.00707107, 7)
        self.assertAlmostEqual(cell["cv"]["loader_cpu_total"], 0.07071068, 7)
        self.assertEqual(cell["cv"]["receiver_cpu_total"], 0)
        self.assertEqual(cell["cv_above_provisional_threshold"], ["loader_cpu_total"])
        self.assertEqual(cell["latency_spread"]["send_to_ack"], {"p50": 0.2, "p95": 0})
        self.assertEqual(result["latency_threshold_proposal"]["send_to_ack"], {"largest_spread": 0.2, "rate": 1000, "at": "p50"})
        self.assertIsNone(self.cell(result, 1000, "I1")["cv"]["receiver_cpu_total"])
        self.assertNotIn("latency_spread", self.cell(result, 1000, "I1"))

    def test_high_point_sets_no_threshold(self):
        self.row(6000, "I2")["delivery"]["latency"]["append_to_ack"]["p95"] = 9_000_000
        result = self.result()
        self.assertEqual(self.cell(result, 6000, "I2")["latency_spread"]["append_to_ack"]["p95"], 1.25)
        self.assertEqual(result["latency_threshold_proposal"]["append_to_ack"]["largest_spread"], 0)

    def test_only_counted_repetitions(self):
        # An invalid and a disturbed repetition with wild figures change nothing but the counts.
        for nth, change in ((0, {"result": "invalid", "invalid_reasons": ["class_invalid"]}), (1, {"window": None})):
            self.row(2500, "I1", nth).update({**change, "records_accepted_by_sink": "1",
                                              "classification": {"class": "lossy", "reasons": ["queue drops"]}})
        result = self.result()
        cell = self.cell(result, 2500, "I1")
        self.assertEqual((cell["valid"], cell["invalid"], cell["host_limited"], cell["counted"]), (4, 1, 1, 3))
        self.assertEqual((cell["cv"]["throughput"], cell["loss_free_repetitions"], cell["loss_agrees"]), (0, 3, True))
        self.assertEqual(self.not_met(result),
                         ["at least 4 repetitions in every cell that are valid and not host_limited"])

    def test_loss(self):
        self.row(6000, "I1", 4)["classification"] = {"class": "lossy", "reasons": ["queue drops"]}
        result = self.result()
        cell = self.cell(result, 6000, "I1")
        self.assertEqual((cell["loss_free_repetitions"], cell["loss_agrees"]), (4, False))
        self.assertTrue(result["usable"], "a loss is a result")

    def test_generator_limited(self):
        rows = [self.row(6000, "I1", nth) for nth in range(3)]
        for row in rows:
            row.update({"result": "invalid", "invalid_reasons": ["pacing"], "pacing": {"met": False}})
        self.assertTrue(self.cell(self.result(), 6000, "I1")["generator_limited"])
        first = copy.deepcopy(rows[0])
        rows[0].update({"result": "valid", "invalid_reasons": [], "pacing": {"met": True}})
        self.assertFalse(self.cell(self.result(), 6000, "I1")["generator_limited"], "two are not enough")
        rows[0].update(first)
        for change in ({"pacing": {"met": None}}, {"invalid_reasons": ["pacing", "control_incomplete"]}):
            kept = copy.deepcopy(rows[2])
            rows[2].update(change)
            self.assertFalse(self.cell(self.result(), 6000, "I1")["generator_limited"], change)
            rows[2].update(kept)

    def test_missing_value(self):
        self.row(1000, "I1")["loader_cpu"]["process_ns"] = None
        self.row(1000, "I2")["delivery"]["latency"]["send_to_ack"]["p95"] = None
        result = self.result()
        self.assertIsNone(self.cell(result, 1000, "I1")["cv"]["loader_cpu_total"])
        self.assertIsNone(result["latency_threshold_proposal"]["send_to_ack"])


class Acceptance(Pilot):
    def only(self, text):
        found = self.not_met(self.result())
        self.assertEqual(len(found), 1, found)
        self.assertIn(text, found[0])

    def test_conditions(self):
        self.conditions["checks"].append({"name": "two", "ok": False})
        self.only("start condition")
        self.conditions = {"checks": [{"name": "one", "ok": True}], "quiet": {"ok": False}}
        self.only("start condition")

    def test_clock_guard(self):
        self.judges[4] = "FAIL"
        self.only("clock guard")
        del self.judges[4]
        self.only("clock guard")

    def test_toolchain(self):
        self.verdict["unchanged"] = False
        self.only("toolchain")
        self.verdict["unchanged"] = True
        self.toolchain["after"] = {"dpkg_history": {"last_entry": "another"}}
        self.only("toolchain")
        self.assertFalse(self.result()["toolchain_unchanged"])

    def test_programs(self):
        self.pilot["programs_unchanged"] = False
        self.only("programs")

    def test_control(self):
        self.rows[0]["control"]["operations"] = 570
        self.assertEqual(self.not_met(self.result()), [])
        self.rows[0]["control"]["operations"] = 569
        self.only("W-control")

    def test_fresh(self):
        changes = (("loader process", 4, lambda row: row["loader_cpu"].update(pid=101, start_time=5001)),
                   ("collector certificate", 3, lambda row: row["delivery"].update(collector_certificate_sha256=f"{2:064x}")),
                   ("stream nonce", 3, lambda row: row["delivery"]["stream"].update(stream_nonce=f"{2:032x}")),
                   ("receiver store", 3, lambda row: row["delivery"].update(receiver_recovered_entries=1)),
                   ("first sequence", 3, lambda row: row["delivery"].update(first_sequence="2")))
        for name, index, change in changes:
            kept = copy.deepcopy(self.rows[index])
            change(self.rows[index])
            with self.subTest(name=name):
                self.only("fresh")
                rule = [rule for rule in self.result()["acceptance"] if "fresh" in rule["rule"]][0]
                self.assertEqual(rule["value"], {"not_shown": [name]})
            self.rows[index] = kept

    def test_raw_records(self):
        self.leave_out = {"run-2/latency.ndjson"}
        self.only("raw record")
        self.leave_out = set()
        self.transfer["mac"]["verified"] = False
        self.only("raw record")

    def test_failed_step(self):
        self.pilot["status"] = "stopped_failed"
        self.rows = self.rows[:27]
        self.rows[-1].update({"step_exit": 1, "result": "failed", "invalid_reasons": ["step_failed"]})
        found = self.not_met(self.result())
        self.assertEqual(found, ["the series is complete", "every repetition passed the harness's own checks"])


class Interrupted(Pilot):
    def test_from_its_lines(self):
        self.summary = False
        self.rows = self.rows[:8]
        result = self.result()
        self.assertEqual((result["status"], result["purpose"], len(result["rows"])), ("interrupted", "pilot", 8))
        self.assertEqual(result["unfinished"], {"number": 9, "round": "2", "rate": 1000, "configuration": "I1"})
        self.assertFalse(result["usable"])
        self.assertIn("the series is complete", self.not_met(result))
        self.assertEqual(self.cell(result, 1000, "I1")["counted"], 2)

    def test_nothing_to_read(self):
        done = subprocess.run([sys.executable, "-I", str(HERE / "pilot-final.py"), "--series", str(self.root), "--mac",
                               str(self.root), "--out", str(self.root / "o")], capture_output=True, text=True, check=False)
        self.assertEqual(done.returncode, 2)
        self.assertFalse((self.root / "o").exists())


if __name__ == "__main__":
    unittest.main()
