#!/usr/bin/env python3
"""Tests of capacity-measures.py on synthetic steps (capacity_step_fixture.py): the values of a good
step, and one planted fault for every rule. Portable. Run through capacity-measures.test.sh."""

import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
TOOL = os.path.join(HERE, "capacity-measures.py")
spec = importlib.util.spec_from_file_location("fixture", os.path.join(HERE, "capacity_step_fixture.py"))
fixture = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fixture)

MS = fixture.MS
SECOND = 1000 * MS
CPU_START, CONTROL_START, LOAD_START = 100 * SECOND, 99 * SECOND, 101 * SECOND
LOAD_END, CONTROL_END, CPU_END, DRAIN_END = 111 * SECOND, 112 * SECOND, 113 * SECOND, 114 * SECOND
ROLES = {"I1": ("forge_sensor_sm", "producer", "consumer"),
         "I1-null": ("forge_sensor_sm", "producer", "consumer"),
         "I2": ("forge_sensor_sm", "producer", "consumer", "sender", "bridge")}
LIMIT = 8589934592


SWITCHES = "Name:\tx\nvoluntary_ctxt_switches:\t7\nnonvoluntary_ctxt_switches:\t8\n"


def reading(taken, configuration, factor):
    """Thread i has used factor * (i + 1) * 100 ms; the receiver's two threads the same."""
    def process(pid, names):
        threads = [{"tid": pid + i, "name": name, "ns": factor * (i + 1) * 100 * MS, "wait_ns": factor * MS,
                    "slept": factor * (i + 1), "put_aside": factor,
                    "ticks": factor * (i + 1) * 10} for i, name in enumerate(names)]
        return {"pid": pid, "start_time": 5000 + pid, "ticks": sum(t["ticks"] for t in threads),
                "threads": threads}
    processes = {"loader": process(200, ROLES[configuration])}
    if configuration == "I2":
        processes["receiver"] = process(300, ("forge-sensor-te", "forge-sensor-te"))
    return {"taken": fixture.moment(taken), "ticks_per_second": 100, "processes": processes}


class Step:
    """The files of a good step; a test changes one of them before figures()."""

    def __init__(self, configuration):
        self.configuration = configuration
        self.arguments = []
        self.documents = {
            "summary.json": fixture.summary(configuration, DRAIN_END),
            "capacity-workload.json": fixture.load_record(LOAD_START, LOAD_END),
            "control.json": fixture.control_record(CONTROL_START, CONTROL_END),
            "cpu-start.json": reading(CPU_START, configuration, 1),
            "cpu-end.json": reading(CPU_END, configuration, 3)}
        self.lines = {"health.ndjson": fixture.health(configuration), "events.ndjson": fixture.events("11")}
        self.texts = {"workload.pre": "cgroup_path=/w\ncgroup_id=11\nworkload_pid=70\n",
                      "control.pre": "cgroup_path=/c\ncgroup_id=22\npid=77\n", "control.exit": "0\n"}
        if configuration == "I2":
            self.documents["export-report.json"] = fixture.export_report()
            self.documents["delivery/r1-summary.json"] = fixture.receiver_summary()
            self.lines["latency.ndjson"] = fixture.latency(LOAD_START)
            self.texts["collector-certificate.sha256"] = "ab" * 32 + "  collector.crt\n"

    def compress(self):
        """What event-file.py leaves instead of a readable events.ndjson."""
        del self.lines["events.ndjson"]
        self.arguments = ["--compressed-events", "--max-collector-bytes", str(LIMIT)]
        self.documents["cpu-load-end.json"] = reading(LOAD_END + SECOND // 10, self.configuration, 2)
        self.documents["event-file.json"] = {
            "source": "pack", "complete": True, "fault": None, "elapsed_s": 1.0, "lines": fixture.EVENTS,
            "bytes": 9000, "sha256": "cd" * 32, "gz_bytes": 90, "gz_sha256": "ef" * 32}
        self.documents["event-scan.json"] = {
            "as_recorded": True, "malformed_lines": 0, "lines_without_cgroup": 0, "events_from_control_cgroup": 0,
            "events_outside_workload_cgroup": 0, "sequence": {"first": 1}}
        self.lines["space.ndjson"] = [
            {"monotonic_ns": str(second * SECOND), "free_bytes": 5000 - second, "min_free_bytes": 1000}
            for second in range(99, 117)]
        return self

    def without_file(self):
        """I1-null: the loader wrote to /dev/null; the space was watched all the same."""
        self.compress()
        self.arguments = []
        for name in ("event-file.json", "event-scan.json"):
            del self.documents[name]
        return self

    def figures(self):
        with tempfile.TemporaryDirectory() as run_dir:
            os.mkdir(os.path.join(run_dir, "delivery"))
            texts = dict(self.texts)
            texts.update({name: json.dumps(value) for name, value in self.documents.items()})
            texts.update({name: fixture.json_lines(value) for name, value in self.lines.items()})
            for name, text in texts.items():
                with open(os.path.join(run_dir, name), "w", encoding="utf-8") as file:
                    file.write(text)
            done = subprocess.run([sys.executable, "-I", TOOL, "figures", "--run-dir", run_dir,
                                   "--configuration", self.configuration,
                                   *self.arguments],
                                  check=True, capture_output=True, text=True)
            return json.loads(done.stdout)


def put(document, path, value):
    for key in path[:-1]:
        document = document[key]
    if value is DELETE:
        del document[path[-1]]
    else:
        document[path[-1]] = value


DELETE = object()


class GoodStep(unittest.TestCase):
    maxDiff = None

    def test_i2(self):
        figures = Step("I2").figures()
        self.assertEqual(figures["measure_faults"], [])
        self.assertEqual(figures["queue_policy"], "drop_newest")
        self.assertEqual({name: value["monotonic_ns"] for name, value in figures["window"].items()},
                         {"load_start": str(LOAD_START), "load_end": str(LOAD_END),
                          "drain_end": str(DRAIN_END), "cpu_start": str(CPU_START),
                          "cpu_end": str(CPU_END)})
        self.assertEqual(figures["window"]["load_start"]["utc"], "2026-01-01T00:01:41.000000000Z")
        delivery = figures["delivery"]
        self.assertEqual((delivery["collector_certificate_sha256"], delivery["receiver_recovered_entries"],
                          delivery["first_sequence"]), ("ab" * 32, 0, "1"))
        latency = delivery["latency"]
        self.assertTrue(latency["complete"], latency["incomplete"])
        self.assertEqual(latency["counts"], {"lines": 4, "samples": 4, "durable_acks": 4,
                                             "receiver_batches_new": 4})
        self.assertEqual(latency["not_counted"], {"loss_markers": 0, "lifecycle_only": 2, "before_load": 0})
        self.assertEqual(latency["send_to_ack"],
                         {"unit": "ns", "samples": 2, "p50": 2 * MS, "p95": 4 * MS, "max": 4 * MS,
                          "p99": 4 * MS, "p99_use": "for information only"})
        self.assertEqual([latency["append_to_ack"][name] for name in ("samples", "p50", "p95", "max")],
                         [2, 5 * MS, 9 * MS, 9 * MS])

    def test_cpu(self):
        figures = Step("I2").figures()
        self.assertEqual([(thread["role"], thread["tid"], thread["ns"], thread["ticks"])
                          for thread in figures["loader_cpu"]["threads"]],
                         [("main", 200, 200 * MS, 20), ("producer", 201, 400 * MS, 40),
                          ("consumer", 202, 600 * MS, 60), ("sender", 203, 800 * MS, 80),
                          ("bridge", 204, 1000 * MS, 100)])
        self.assertEqual((figures["loader_cpu"]["process_ns"], figures["loader_cpu"]["start_time"]),
                         (3000 * MS, 5200))
        self.assertEqual((figures["receiver_cpu"]["pid"], figures["receiver_cpu"]["ns"]), (300, 600 * MS))

    def test_i1(self):
        figures = Step("I1").figures()
        self.assertEqual(figures["measure_faults"], [])
        self.assertIsNone(figures["receiver_cpu"])
        self.assertNotIn("delivery", figures)
        self.assertEqual([thread["role"] for thread in figures["loader_cpu"]["threads"]],
                         ["main", "producer", "consumer"])
        self.assertEqual(sum(entry["count"] != "0" for entry in figures["losses"]), 1)

    def test_control(self):
        control = Step("I1").figures()["control"]
        self.assertTrue(control["complete"], control["incomplete"])
        self.assertEqual({name: control[name] for name in
                          ("rate", "planned", "operations", "cgroup_id", "pid", "exit",
                           "events_from_control_cgroup", "events_outside_workload_cgroup",
                           "enter_filtered_rise")},
                         {"rate": 10, "planned": 30, "operations": 30, "cgroup_id": "22", "pid": 77,
                          "exit": 0, "events_from_control_cgroup": 0, "events_outside_workload_cgroup": 0,
                          "enter_filtered_rise": "40"})


class ControlFaults(unittest.TestCase):
    def control(self, change):
        step = Step("I1")
        change(step)
        return step.figures()["control"]

    def test_events(self):
        def one(step):
            step.lines["events.ndjson"][42]["cgroup_id"] = "22"
        control = self.control(one)
        self.assertEqual((control["events_from_control_cgroup"], control["events_outside_workload_cgroup"]),
                         (1, 1))

        def other(step):
            step.lines["events.ndjson"][42]["cgroup_id"] = "33"
        control = self.control(other)
        self.assertEqual((control["events_from_control_cgroup"], control["events_outside_workload_cgroup"]),
                         (0, 1))

    def test_unreadable_events_are_not_zero(self):
        def without(step):
            del step.lines["events.ndjson"][42]["cgroup_id"]
        self.assertIsNone(self.control(without)["events_from_control_cgroup"])
        self.assertIsNone(self.control(lambda step: step.lines.pop("events.ndjson"))
                          ["events_outside_workload_cgroup"])

    def test_same_cgroup_is_no_control(self):
        control = self.control(lambda step: step.texts.update({"control.pre": "cgroup_id=11\n"}))
        self.assertFalse(control["complete"])
        self.assertIsNone(control["events_from_control_cgroup"])

    def test_incomplete(self):
        def record(**values):
            return lambda step: step.documents["control.json"].update(values)
        changes = {
            "94 %": record(planned=100, operations=94), "another rate": record(rate_per_second=20),
            "failed opens": record(failed=1), "ended by itself": record(stopped_by_file=False),
            "late": record(start=fixture.moment(LOAD_START + 1)),
            "early end": record(end=fixture.moment(LOAD_END - 1)), "nothing planned": record(planned=0),
            "exit status": lambda step: step.texts.update({"control.exit": "1\n"}),
            "no record": lambda step: step.documents.pop("control.json"),
            "no cgroup": lambda step: step.texts.pop("control.pre")}
        for name, change in changes.items():
            with self.subTest(name):
                self.assertFalse(self.control(change)["complete"])
        self.assertTrue(self.control(record(planned=100, operations=95))["complete"], "95 % is enough")


class LatencyFaults(unittest.TestCase):
    def latency(self, change):
        step = Step("I2")
        change(step)
        figures = step.figures()
        self.assertEqual([fault for fault in figures["measure_faults"] if not fault.startswith("losses:")],
                         [], "the latency has its own verdict")
        return figures["delivery"]["latency"]

    def test_every_rule(self):
        def line(number, **values):
            return lambda step: step.lines["latency.ndjson"][number].update(values)

        def delivery(*path_and_value):
            *path, value = path_and_value
            return lambda step: put(step.documents["summary.json"]["delivery"], path, value)
        acked = LOAD_START + 20 * MS
        changes = {
            "no file": lambda step: step.lines.pop("latency.ndjson"),
            "empty file": lambda step: step.lines.update({"latency.ndjson": []}),
            "a line is missing": lambda step: step.lines["latency.ndjson"].pop(0),
            "another schema": line(1, schema_version="2.0"),
            "a time is no decimal string": line(1, acked_monotonic_ns=acked),
            "samples": delivery("latency_log", "samples", 5),
            "not kept": delivery("latency_log", "not_kept", 1),
            "lifecycle numbers not kept": delivery("latency_log", "lifecycle_numbers_not_kept", 1),
            "no latency log": delivery("latency_log", None),
            "more ACKs": delivery("sender", "durable_acks", 5),
            "settled by coverage": delivery("sender", "settled_by_coverage", 1),
            "not durable": delivery("sender", "non_durable_acks", 1),
            "duplicates": delivery("sender", "duplicates", 1),
            "pending": delivery("sender", "pending_records", 1),
            "unknown pending": delivery("sender", "pending_records", None),
            "not drained": delivery("drained", False),
            "receiver batches": lambda step: put(step.documents["export-report.json"],
                                                 ("batches", "new"), 3),
            "already settled": line(1, spool_answer="already_settled"), "duplicate": line(1, duplicate=True),
            "another boot": line(1, current_boot=False),
            "times out of order": line(1, send_start_monotonic_ns=str(acked + 1)),
            "one data event too many": line(1, data_events=51),
            "one lifecycle record too few": line(0, lifecycle_records=1)}
        for name, change in changes.items():
            with self.subTest(name):
                latency = self.latency(change)
                self.assertFalse(latency["complete"])
                self.assertTrue(latency["incomplete"])

    def test_batch_before_the_load_is_not_counted(self):
        def early(step):
            step.lines["latency.ndjson"][1]["acked_monotonic_ns"] = str(LOAD_START - 1)
            step.lines["latency.ndjson"][1]["sent_monotonic_ns"] = str(LOAD_START - 2)
            step.lines["latency.ndjson"][1]["send_start_monotonic_ns"] = str(LOAD_START - 3)
            step.lines["latency.ndjson"][1]["created_monotonic_ns"] = str(LOAD_START - 4)
        latency = self.latency(early)
        self.assertTrue(latency["complete"], latency["incomplete"])
        self.assertEqual((latency["send_to_ack"]["samples"], latency["not_counted"]["before_load"]), (1, 1))

    def test_nearest_rank(self):
        spec = importlib.util.spec_from_file_location("measures", TOOL)
        measures = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(measures)
        member = measures.latency_member(range(200, 0, -1))
        self.assertEqual([member[name] for name in ("samples", "p50", "p95", "p99", "max")],
                         [200, 100, 190, 198, 200])
        self.assertEqual(measures.latency_member([7])["p50"], 7)
        self.assertIsNone(measures.latency_member([])["p50"])


class CpuAndWindowFaults(unittest.TestCase):
    def fault(self, configuration, change, start):
        step = Step(configuration)
        change(step.documents)
        faults = step.figures()["measure_faults"]
        self.assertTrue(any(fault.startswith(start) for fault in faults), faults)

    def test_cpu(self):
        def loader(*path_and_value):
            *path, value = path_and_value
            return lambda documents: put(documents["cpu-end.json"]["processes"]["loader"], path, value)
        changes = {
            "no reading": lambda documents: documents.pop("cpu-start.json"),
            "another process": loader("start_time", 1), "a new thread": loader("threads", 2, "tid", 999),
            "a thread without its role": loader("threads", 1, "name", "forge_sensor_sm"),
            "a counter went down": loader("threads", 1, "ns", 0),
            "0.06 s apart": loader("ticks", 450 + 6)}
        for name, change in changes.items():
            with self.subTest(name):
                self.fault("I2", change, "loader_cpu:")
        self.fault("I2", lambda documents: documents["cpu-end.json"]["processes"].pop("receiver"),
                   "receiver_cpu:")
        self.fault("I1", lambda documents: documents["cpu-end.json"]["processes"]["loader"]["threads"].pop(),
                   "loader_cpu:")
        step = Step("I2")
        step.documents["cpu-end.json"]["processes"]["loader"]["ticks"] = 450 + 5
        self.assertEqual(step.figures()["measure_faults"], [], "0.05 s apart is allowed")

    def test_window(self):
        for name, path, value in (
                ("no start", ("capacity-workload.json", "start"), DELETE),
                ("no end of the drain", ("summary.json", "window"), DELETE),
                ("no wall clock", ("summary.json", "window", "drain_end", "utc"), None),
                ("load before the first reading", ("capacity-workload.json", "start"),
                 fixture.moment(CPU_START - 1)),
                ("reading before the end of the load", ("cpu-end.json", "taken"),
                 fixture.moment(LOAD_END - 1)),
                ("drain before the end of the load", ("summary.json", "window", "drain_end"),
                 fixture.moment(LOAD_END - 1))):
            with self.subTest(name):
                self.fault("I1", lambda documents, path=path, value=value: put(documents, path, value),
                           "window:")


class LossesAndQueue(unittest.TestCase):
    def test_every_stage_once(self):
        stages = [entry["stage"] for entry in Step("I2").figures()["losses"]]
        self.assertEqual(len(stages), len(set(stages)))
        self.assertEqual(len(stages), 24)

    def test_counts(self):
        groups = ("kernel_groups", "file")
        cases = (
            (("kernel_groups", "file", "rb_reserve_failed"), "3", "kernel_file_ring", "exact", "3"),
            (("kernel_groups", "file", "store_failed"), "3", "kernel_file_arguments", "exact", "3"),
            (("kernel_groups", "network", "rb_reserve_failed"), "3", "kernel_network_ring", "exact", "3"),
            (("kernel_counters", "rb_reserve_failed"), "3", "kernel_process_ring", "exact", "3"),
            ((*groups, "stored"), "102", "kernel_file_no_report", "exact", "2"),
            ((*groups, "emitted"), "101", "kernel_file_no_report", "exact", "unknown"),
            (("undelivered_at_stop",), "3", "ring_at_stop", "exact", "3"),
            (("source_counters", "malformed"), "3", "reader_malformed", "exact", "3"),
            (("pipeline", "parser_rejected"), "3", "reader_rejected", "exact", "3"),
            (("pipeline", "queue_dropped"), "3", "queue", "exact", "3"),
            (("pipeline", "sink_rejected"), "3", "sink", "exact", "3"),
            (("delivery", "spool_loss"), "3", "spool_loss", "exact", "3"),
            (("delivery", "spool_loss"), None, "spool_loss", "unknown", "unknown"),
            (("delivery", "transport_loss"), None, "transport_loss", "unknown", "unknown"),
            (("delivery", "sender", "quarantined_events"), 3, "quarantined_events", "exact", "3"),
            (("delivery", "sender", "unsendable_records"), 3, "unsendable_records", "exact", "3"),
            (("kernel_seq_gaps",), "3", "kernel_sequence_gaps", "lower_bound", "3"),
            (("kernel_groups", "recursion_misses"), "3", "kernel_recursion", "unknown", "3"),
            (("kernel_groups", "network", "track_failed"), "3", "kernel_network_tracking", "unknown", "3"),
            ((*groups, "exit_without_enter"), "2", "exit_without_enter", "possible_unrecorded", "2"),
            ((*groups, "compat_ignored"), "3", "compat_ignored", "possible_unrecorded", "3"),
            ((*groups, "compat_ignored"), DELETE, "compat_ignored", "possible_unrecorded", "unknown"),
            (("undelivered_at_stop",), 0, "ring_at_stop", "exact", "unknown"))
        for path, value, stage, category, expected in cases:
            with self.subTest(stage=stage, value=str(value)):
                step = Step("I2")
                put(step.documents["summary.json"], path, value)
                if stage == "kernel_file_ring":  # a call with no room in the ring is not emitted
                    put(step.documents["summary.json"], (*groups, "emitted"), "97")
                figures = step.figures()
                entry = next(entry for entry in figures["losses"] if entry["stage"] == stage)
                self.assertEqual((entry["category"], entry["count"]), (category, expected))
                self.assertEqual(any(fault.startswith("losses:") for fault in figures["measure_faults"]),
                                 expected == "unknown")

    def test_receiver_and_sequencer(self):
        step = Step("I2")
        step.documents["export-report.json"]["records"]["events"] = 97
        step.lines["health.ndjson"][-1]["counters"]["sequencer"]["exhausted_drops"] = "4"
        counts = {entry["stage"]: entry["count"] for entry in step.figures()["losses"]}
        self.assertEqual((counts["receiver"], counts["sequencer_exhausted"]), ("3", "4"))

    def test_queue_and_receiver_state(self):
        def health(name, value):
            return lambda step: put(step.lines["health.ndjson"][-1]["counters"]["queue"], (name,), value)
        for start, change in (
                ("queue:", lambda step: put(step.documents["summary.json"], ("queue", "policy"), "drop_oldest")),
                ("queue:", health("dropped_oldest", "1")), ("queue:", health("block_timeouts", DELETE)),
                ("delivery:", lambda step: step.texts.pop("collector-certificate.sha256")),
                ("delivery:", lambda step: put(step.documents["export-report.json"]["streams"][0],
                                               ("first_sequence",), "2")),
                ("delivery:", lambda step: put(step.documents["delivery/r1-summary.json"],
                                               ("store", "recovery", "entries"), 1))):
            step = Step("I2")
            change(step)
            with self.subTest(start):
                self.assertTrue([f for f in step.figures()["measure_faults"] if f.startswith(start)])


class CompressedEvents(unittest.TestCase):
    def test_good(self):
        for configuration in ("I1", "I2"):
            figures = Step(configuration).compress().figures()
            self.assertEqual(figures["measure_faults"], [])
            self.assertEqual((figures["event_file"]["lines"], figures["event_file"]["sequence"]), (100, {"first": 1}))
            self.assertEqual(figures["space"], {"samples": 18, "largest_gap_s": 1.0, "smallest_free_bytes": 4884,
                                                "min_free_bytes": 1000})
            self.assertEqual((figures["control"]["events_from_control_cgroup"],
                              figures["control"]["events_outside_workload_cgroup"]), (0, 0))

    def test_not_asked_for(self):
        figures = Step("I1").figures()
        self.assertFalse({"event_file", "space"} & set(figures))

    def faults(self, change, configuration="I1"):
        step = Step(configuration).compress()
        change(step)
        figures = step.figures()
        return figures, figures["measure_faults"]

    def test_event_file(self):
        for document, path, value, text in (
                ("event-file.json", ("complete",), False, "not complete"),
                ("event-file.json", ("complete",), DELETE, "not complete"),
                ("event-file.json", ("lines",), 99, "99 lines, expected 100"),
                ("event-file.json", ("lines",), DELETE, "None lines"),
                ("event-scan.json", ("malformed_lines",), 1, "not events"),
                ("event-scan.json", ("malformed_lines",), DELETE, "not events"),
                ("event-scan.json", ("lines_without_cgroup",), 1, "not events")):
            _, faults = self.faults(lambda step, d=document, p=path, v=value: put(step.documents[d], p, v))
            self.assertTrue(any(fault.startswith("event_file: ") and text in fault for fault in faults), (text, faults))
        _, faults = self.faults(lambda step: put(step.documents["export-report.json"], ("records", "events"), 101), "I2")
        self.assertIn("event_file: 100 lines, expected 101", faults)

    def test_scan_counts(self):
        figures, _ = self.faults(lambda step: put(step.documents["event-scan.json"],
                                                  ("events_from_control_cgroup",), 3))
        self.assertEqual(figures["control"]["events_from_control_cgroup"], 3)
        for value in (False, None, DELETE):
            figures, faults = self.faults(lambda step, v=value: put(step.documents["event-scan.json"],
                                                                    ("as_recorded",), v))
            self.assertIn("event_file: the pass over it did not find what was recorded", faults)
            self.assertIsNone(figures["control"]["events_outside_workload_cgroup"], "unknown, never 0")

    def test_space(self):
        def samples(change):
            def apply(step):
                step.lines["space.ndjson"] = change(step.lines["space.ndjson"])
            return self.faults(apply)[1]

        throughout = "space: not watched throughout, or more than 10 s without a reading"
        self.assertEqual(samples(lambda lines: []), ["space: not watched"])
        self.assertEqual(samples(lambda lines: lines[2:]), [throughout], "it began after the first CPU reading")
        self.assertEqual(samples(lambda lines: lines[:-3]), [throughout], "it ended before the drain did")
        self.assertEqual(samples(lambda lines: lines[:3] + lines[14:]), [throughout], "11 s apart")
        self.assertEqual(samples(lambda lines: lines[:3] + lines[12:]), [], "10 s apart")
        self.assertEqual(samples(lambda lines: lines[:5] + [{**lines[5], "free_bytes": 999}] + lines[6:]),
                         ["space: below the minimum"])
        self.assertEqual(samples(lambda lines: lines[:5] + [{**lines[5], "free_bytes": None}] + lines[6:]),
                         ["space: not watched"])


class ReceiverLimit(unittest.TestCase):
    def limit(self, change=lambda step: None):
        step = Step("I2").compress()
        change(step)
        figures = step.figures()
        return figures["receiver_limit"], figures["measure_faults"]

    def test_good(self):
        """Two threads: 100 and 200 ms in the 11.1 s from the first reading to the one after the load."""
        limit, faults = self.limit()
        self.assertEqual(faults, [])
        self.assertEqual((limit["max_collector_bytes"], limit["capacity_rejections"], limit["limited_by_receiver"]),
                         (LIMIT, 0, False))
        self.assertEqual([(thread["role"], thread["ns"], thread["wait_ns"]) for thread in limit["threads"]],
                         [("main", 100 * MS, MS), ("forge-sensor-te", 200 * MS, MS)])
        self.assertAlmostEqual(limit["busiest_share"], 0.2 / 11.1)

    def test_only_for_i2_and_when_asked_for(self):
        self.assertNotIn("receiver_limit", Step("I2").figures())
        self.assertNotIn("receiver_limit", Step("I1").compress().figures())

    def test_from_90_percent_on(self):
        for used, limited in ((9989, False), (9990, True)):  # of 11,100 ms
            limit, _ = self.limit(lambda step, n=used: put(
                step.documents["cpu-load-end.json"], ("processes", "receiver", "threads", 1, "ns"), (200 + n) * MS))
            self.assertIs(limit["limited_by_receiver"], limited)

    def test_refusals(self):
        path = ("store", "run", "capacity_rejections")
        limit, faults = self.limit(lambda step: put(step.documents["delivery/r1-summary.json"], path, 3))
        self.assertEqual((limit["capacity_rejections"], faults), (3, []))
        for value in (DELETE, None, -1, "0"):
            limit, faults = self.limit(lambda step, v=value: put(step.documents["delivery/r1-summary.json"], path, v))
            self.assertEqual((limit["capacity_rejections"], faults),
                             (None, ["receiver_limit: the refusals at the limit are unknown"]))

    def test_an_unknown_share_is_not_small(self):
        receiver = ("processes", "receiver")
        for change in (lambda step: step.documents.pop("cpu-load-end.json"),
                       lambda step: put(step.documents["cpu-load-end.json"], receiver, DELETE),
                       lambda step: put(step.documents["cpu-load-end.json"], (*receiver, "start_time"), 1),
                       lambda step: put(step.documents["cpu-load-end.json"], (*receiver, "threads", 1), DELETE),
                       lambda step: put(step.documents["cpu-load-end.json"], (*receiver, "threads", 1, "ns"), 0),
                       lambda step: put(step.documents["cpu-load-end.json"], ("taken",), fixture.moment(CPU_START))):
            limit, _ = self.limit(change)
            self.assertEqual((limit["busiest_share"], limit["limited_by_receiver"], limit["max_collector_bytes"]),
                             (None, None, LIMIT))


class WithoutEventFile(unittest.TestCase):
    def step(self, change=lambda step: None):
        step = Step("I1-null").without_file()
        change(step)
        return step.figures()

    def test_good(self):
        figures = self.step()
        self.assertEqual(figures["measure_faults"], [])
        self.assertEqual((figures["event_file"], figures["space"]["samples"]), (None, 18))
        self.assertEqual(figures["counter_check"], {"basis": "counters", "offered_opens": 100,
                                                    "records_beyond_offered": 0, "control_apart": True})
        self.assertEqual((figures["control"]["complete"], figures["control"]["events_from_control_cgroup"],
                          figures["control"]["events_outside_workload_cgroup"]), (True, None, None))

    def test_the_control_apart(self):
        def beyond(stored, failed="0", operations=30):
            def change(step):
                step.documents["summary.json"]["kernel_groups"]["file"].update(stored=stored, store_failed=failed)
                step.documents["control.json"]["operations"] = operations
            return self.step(change)["counter_check"]["control_apart"]
        for stored, failed, operations, apart in (
                ("118", "0", 30, True), ("129", "0", 30, True), ("130", "0", 30, False), ("99", "0", 30, False),
                ("99", "1", 30, True), ("120", "10", 30, False), ("109", "0", None, True), ("110", "0", None, False)):
            with self.subTest(stored=stored, failed=failed, operations=operations):
                self.assertIs(beyond(stored, failed, operations), apart)

    def test_a_missing_counter(self):
        for document, path in (("summary.json", ("kernel_groups", "file", "stored")),
                               ("summary.json", ("kernel_groups", "file", "store_failed")),
                               ("capacity-workload.json", ("opens",))):
            figures = self.step(lambda step, d=document, p=path: put(step.documents[d], p, DELETE))
            self.assertIn("counter_check: a counter is missing", figures["measure_faults"])
            self.assertIsNone(figures["counter_check"]["control_apart"])


class Reading(unittest.TestCase):
    """The reader of /proc, on a made-up /proc and, on Linux, on this process."""

    def read(self, *arguments):
        with tempfile.TemporaryDirectory() as work:
            out = os.path.join(work, "out.json")
            done = subprocess.run([sys.executable, "-I", TOOL, "cpu", "--out", out, *arguments],
                                  capture_output=True, text=True, check=False)
            value = None
            if os.path.exists(out):
                with open(out, encoding="utf-8") as file:
                    value = json.load(file)
            return done.returncode, value

    def test_made_up_process(self):
        with tempfile.TemporaryDirectory() as proc:
            def stat(pid, name, user, system):
                fields = ["S", "1", "1", "1", "0", "-1", "0", "0", "0", "0", "0", str(user), str(system),
                          "0", "0", "20", "0", "2", "0", "987654", "0"]
                return f"{pid} ({name}) " + " ".join(fields) + "\n"
            for path, text in (("50/stat", stat(50, "odd) name (x", 30, 12)),
                               ("50/task/50/stat", stat(50, "odd) name (x", 10, 2)),
                               ("50/task/50/schedstat", "123456789 5 6\n"),
                               ("50/task/50/status", SWITCHES),
                               ("50/task/51/status", SWITCHES),
                               ("50/task/51/stat", stat(51, "producer", 20, 10)),
                               ("50/task/51/schedstat", "300000000 5 6\n")):
                os.makedirs(os.path.join(proc, os.path.dirname(path)), exist_ok=True)
                with open(os.path.join(proc, path), "w", encoding="utf-8") as file:
                    file.write(text)
            status, value = self.read("--proc", proc, "loader=50")
            self.assertEqual(status, 0)
            self.assertEqual(value["processes"]["loader"],
                             {"pid": 50, "start_time": 987654, "ticks": 42, "threads": [
                                 {"tid": 50, "name": "odd) name (x", "ticks": 12, "ns": 123456789, "wait_ns": 5,
                                  "slept": 7, "put_aside": 8},
                                 {"tid": 51, "name": "producer", "ticks": 30, "ns": 300000000, "wait_ns": 5,
                                  "slept": 7, "put_aside": 8}]})
            self.assertRegex(value["taken"]["utc"], r"^20\d\d-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{9}Z$")
            self.assertEqual(self.read("--proc", proc, "loader=51"), (2, None))
            self.assertEqual(self.read("--proc", proc, "50"), (2, None))

    @unittest.skipUnless(sys.platform == "linux", "Linux only: /proc")
    def test_this_process(self):
        first = self.read(f"loader={os.getpid()}")[1]["processes"]["loader"]
        end = os.times().user + 0.3
        while os.times().user < end:
            pass
        last = self.read(f"loader={os.getpid()}")[1]["processes"]["loader"]
        seconds = (last["threads"][0]["ns"] - first["threads"][0]["ns"]) / 1e9
        self.assertGreater(seconds, 0.25)
        self.assertLess(abs(seconds - (last["ticks"] - first["ticks"]) / os.sysconf("SC_CLK_TCK")), 0.05)


if __name__ == "__main__":
    unittest.main()
