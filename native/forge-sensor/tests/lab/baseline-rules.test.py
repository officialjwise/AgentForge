#!/usr/bin/env python3
"""Tests of baseline-rules.py: made-up series, played to their end try by try. Nothing is measured.
Run: baseline-rules.test.py [CLASS ...]"""

import collections
import importlib.util
import json
import pathlib
import subprocess
import sys
import tempfile
import unittest

sys.dont_write_bytecode = True
HERE = pathlib.Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("baseline_rules", HERE / "baseline-rules.py")
rules = importlib.util.module_from_spec(spec)
spec.loader.exec_module(rules)

SERIES = {"rates": [1000, 5000, 10000, 20000, 50000, 100000], "null_rates": [20000, 50000, 100000],
          "seconds": 60, "narrowing_steps": 3, "burst_opens": 20000}
CALM = {"throughput": 100, "loader_cpu": 100, "receiver_cpu": 100, "send_to_ack_p50": 100, "send_to_ack_p95": 100,
        "append_to_ack_p50": 100, "append_to_ack_p95": 100}


def tried(outcome="loss_free", **figures):
    """A try: "loss_free", "lossy", "miss", or reasons with a class, such as "control_incomplete:lossy"."""
    if outcome in ("loss_free", "lossy"):
        return {"class": outcome, "reasons": [], "figures": {**CALM, **figures}}
    reasons, _, name = outcome.partition(":")
    return {"class": name or "loss_free", "reasons": ["pacing"] if reasons == "miss" else reasons.split("+"),
            "figures": {**CALM, **figures}}


def play(world, series=None, limit=400, seconds=0):
    """world(rate, configuration, number of the try at this point, from 1) -> tried(); until the end."""
    rows, seen = [], collections.Counter()
    series = series or SERIES
    while True:
        answer = rules.decide(series, rows, len(rows) * seconds)
        if answer["action"] == "end":
            return rows, answer, rules.table(series, rows)
        key = answer["rate"], answer["configuration"]
        seen[key] += 1
        rows.append({"number": len(rows) + 1, "block": answer["block"], "rate": answer["rate"], "opens": answer["opens"],
                     "configuration": answer["configuration"], "loop": answer["loop"], **world(*key, seen[key])})
        assert len(rows) < limit, "the series does not end"


def at(table, rate, configuration):
    return next(entry for entry in table["points"] if (entry["rate"], entry["configuration"]) == (rate, configuration))


def runs(rows, block=None):
    return collections.Counter((row["rate"], row["configuration"]) for row in rows if block in (None, row["block"]))


def special(cases, limit=float("inf"), default="loss_free"):
    """A world that loses above `limit`, with given lists of outcomes for some points."""
    def world(rate, configuration, number):
        outcomes = cases.get((rate, configuration), ())
        if number <= len(outcomes):
            return tried(outcomes[number - 1]) if isinstance(outcomes[number - 1], str) else outcomes[number - 1]
        return tried("lossy" if rate is not None and rate > limit else default)
    return world


class Order(unittest.TestCase):
    def test_first_block(self):
        rows, _, _ = play(special({}))
        first = rows[:45]
        self.assertEqual({row["block"] for row in first}, {"grid"})
        for number in range(3):
            self.assertEqual(set(runs(first[15 * number:15 * (number + 1)]).values()), {1})
        self.assertEqual([(row["rate"], row["configuration"]) for row in first[:4]],
                         [(5000, "I1"), (5000, "I2"), (10000, "I1"), (10000, "I2")])
        self.assertEqual([row["rate"] for row in (first[0], first[15], first[30])], [5000, 10000, 20000])
        self.assertEqual([row["configuration"] for row in first[15 + 0:15 + 2]], ["I2", "I1"])

    def test_the_plan_is_what_runs(self):
        with tempfile.TemporaryDirectory() as directory:
            path = pathlib.Path(directory, "series.json")
            path.write_text(json.dumps(SERIES))
            done = subprocess.run([sys.executable, "-I", str(HERE / "baseline-rules.py"), "plan", "--series", str(path)],
                                  capture_output=True, text=True, check=True)
        plan = json.loads(done.stdout)
        rows, _, _ = play(special({}))
        self.assertEqual([(entry["rate"], entry["configuration"]) for entry in plan["first_block"]],
                         [(row["rate"], row["configuration"]) for row in rows[:45]])
        self.assertEqual((plan["longest_possible_runs"], plan["time_limit_s"]), (203, 18000))

    def test_no_series_is_longer_than_the_plan_says(self):
        varying = [tried(throughput=100 * (1 + number % 2)) for number in range(9)]

        def world(rate, configuration, number):
            if rate is None:
                return tried()
            outcome = "lossy" if rate > (18000 if configuration != "I2" else 13000) else "loss_free"
            if number <= 2:
                return tried("miss")
            return {**varying[number], "class": outcome}
        rows, answer, _ = play(world)
        self.assertEqual(answer["status"], "complete")
        self.assertGreater(len(rows), 150)
        self.assertLessEqual(len(rows), 203 - rules.INVALID_PER_SERIES)

    def test_rows_that_do_not_follow_the_rules(self):
        rows, _, _ = play(special({}))
        for changed in ([rows[1], rows[0], *rows[2:]], [{**rows[0], "rate": 7}, *rows[1:]], rows + [rows[-1]]):
            with self.assertRaises(rules.RowsError):
                rules.decide(SERIES, changed, 0)


class Points(unittest.TestCase):
    def one(self, *outcomes, configuration="I2", default="loss_free"):
        rows, _, table = play(special({(5000, configuration): outcomes}, limit=60000, default=default))
        return runs(rows)[5000, configuration], at(table, 5000, configuration)

    def test_three_calm_runs(self):
        count, state = self.one()
        self.assertEqual((count, state["state"], state["class"], state["high_variability"]),
                         (3, "measured", "loss_free", []))

    def test_misses(self):
        for outcomes, count, state in (
                (["miss"], 4, "measured"), (["miss", "loss_free", "miss"], 5, "measured"),
                (["miss"] * 3, 3, "not measured"), (["miss", "miss", "loss_free", "miss"], 4, "not measured"),
                (["loss_free", "loss_free", "miss", "miss", "miss"], 5, "not measured")):
            with self.subTest(outcomes=outcomes):
                found, entry = self.one(*outcomes)
                self.assertEqual((found, entry["state"]), (count, state))
                self.assertEqual(entry["class"], "loss_free" if state == "measured" else None)

    def test_variation_asks_for_five(self):
        limits = {"throughput": 0.05, "loader_cpu": 0.05, "receiver_cpu": 0.05, "send_to_ack_p50": 0.311,
                  "send_to_ack_p95": 0.311, "append_to_ack_p50": 0.138, "append_to_ack_p95": 0.138}
        for name, limit in limits.items():
            latency = name not in ("throughput", "loader_cpu", "receiver_cpu")
            # Spread: (max - min) / median. CV of 100-d, 100, 100+d: d / 100.
            for factor, count in ((0.99, 3), (1.01, 5)):
                d = 100 * limit * factor / (2 if latency else 1)
                with self.subTest(name=name, factor=factor):
                    found, entry = self.one(tried(**{name: 100 - d}), tried(), tried(**{name: 100 + d}))
                    self.assertEqual((found, entry["high_variability"]),
                                     (count, [name] if latency and count == 5 else []))

    def test_five_that_vary(self):
        found, entry = self.one(*[tried(loader_cpu=100 + 40 * (number % 2)) for number in range(5)])
        self.assertEqual((found, entry["state"], entry["high_variability"], entry["class"]),
                         (5, "measured", ["loader_cpu"], "loss_free"))

    def test_a_calm_fourth_does_not_end_it(self):
        """CV of 100, 100, 109 is above 5 %, of 100, 100, 109, 105 below."""
        found, _ = self.one(tried(), tried(), tried(throughput=109), tried(throughput=105))
        self.assertEqual(found, 5)

    def test_unknown_is_above(self):
        found, entry = self.one(tried(send_to_ack_p95=None))
        self.assertEqual((found, entry["high_variability"]), (5, ["send_to_ack_p95"]))

    def test_i1_has_no_receiver(self):
        found, entry = self.one(*[tried(receiver_cpu=None, send_to_ack_p50=None)] * 3, configuration="I1")
        self.assertEqual((found, sorted(entry["variation"])), (3, ["loader_cpu", "throughput"]))

    def test_disagreement(self):
        found, entry = self.one("loss_free", "lossy")
        self.assertEqual((found, entry["class"], entry["loss_free_tries"], entry["lossy_tries"]), (5, "lossy", 4, 1))
        found, entry = self.one("lossy", "lossy", "lossy")
        self.assertEqual((found, entry["class"]), (3, "lossy"))

    def test_five_needed_and_missed(self):
        """2 misses, then 3 valid that vary: 2 further tries (P1); a third miss ends the point."""
        vary = [tried(), tried(), tried(throughput=150)]
        found, entry = self.one("miss", "miss", *vary)
        self.assertEqual((found, entry["valid"], entry["short_of_5"]), (7, 5, False))
        found, entry = self.one("miss", "miss", *vary, "loss_free", "miss")
        self.assertEqual((found, entry["valid"], entry["short_of_5"], entry["state"], entry["high_variability"]),
                         (7, 4, True, "measured", ["throughput"]))

    def test_invalid(self):
        found, entry = self.one("host_limited", "clock_guard")
        self.assertEqual((found, entry["state"], entry["invalid"], entry["misses"]), (5, "measured", 2, 0))
        found, entry = self.one("host_limited", "clock_guard", "receiver_limit")
        self.assertEqual((found, entry["state"], entry["more"]), (3, "incomplete", False))

    def test_pacing_with_another_reason_is_invalid(self):
        _, entry = self.one("pacing+host_limited:lossy", "pacing+control_incomplete")
        self.assertEqual((entry["invalid"], entry["misses"], entry["unexplained"] != []), (2, 0, True))

    def test_a_class_that_is_neither_is_not_valid(self):
        for name in ("invalid", None):
            self.assertEqual(rules.kind({"reasons": [], "class": name}), "invalid")


class Highest(unittest.TestCase):
    def test_bisection(self):
        rows, answer, table = play(special({}, limit=17000))
        self.assertEqual(answer["status"], "complete")
        for form in ("I1", "I2", "I1-null"):
            result = table["forms"][form]
            # 10,000 to 20,000: 15,000 holds, 17,500 loses, 16,250 becomes 16,000 and holds.
            self.assertEqual((result["highest_loss_free_rate"], result["narrowing_steps_done"], result["text"]),
                             (16000, 3, "no loss in 5 of 5 runs of 60 s at 16000 events per second"
                              + (" by the counters, without an event file" if form == "I1-null" else "")))
            self.assertEqual(runs(rows)[16000, form], 5)
        self.assertEqual(runs(rows, "null-lower"), {(rate, "I1-null"): 3 for rate in (1000, 5000, 10000)})

    def test_rounding_goes_down(self):
        states = {10000: rules.point([{"number": n, **tried()} for n in range(3)], "I1"),
                  12500: rules.point([{"number": n, **tried("lossy")} for n in range(3)], "I1")}
        self.assertEqual(rules.middle(states), (11000, None))
        for low, high in ((10000, 10500), (10000, 10999)):
            self.assertIsNone(rules.middle({low: states[10000], high: states[12500]})[0])

    def test_nothing_lost(self):
        rows, answer, table = play(special({}))
        self.assertEqual(answer["status"], "complete")
        self.assertEqual(table["forms"]["I1"]["highest_loss_free_rate"], 100000)
        self.assertIn("at least", table["forms"]["I1"]["narrowing_ended"])
        self.assertEqual(len(rows), 45 + 6 + 6)

    def test_the_lowest_rate_loses(self):
        rows, answer, table = play(special({}, limit=500))
        self.assertEqual(answer["status"], "complete")
        self.assertEqual({row["block"] for row in rows}, {"grid", "null-lower", "burst"})
        for form in table["forms"].values():
            self.assertEqual((form["highest_loss_free_rate"], form["text"]), (None, "no loss-free rate established"))

    def test_the_fifth_run_loses(self):
        _, _, table = play(special({(16000, "I1"): ["loss_free"] * 4 + ["lossy"]}, limit=17000))
        self.assertEqual(table["forms"]["I1"]["highest_loss_free_rate"], 15000)
        self.assertEqual((at(table, 15000, "I1")["valid"], at(table, 16000, "I1")["class"]), (5, "lossy"))
        self.assertEqual(at(table, 16000, "I1")["lossy_tries"], 1)

    def test_a_loss_on_the_way_to_five_opens_the_steps_that_are_left(self):
        # Loss-free in the grid up to the top, so nothing to narrow; then the fourth run loses.
        rows, answer, table = play(special({(100000, "I1"): ["loss_free"] * 3 + ["lossy"]}))
        result = table["forms"]["I1"]
        self.assertEqual((answer["status"], result["highest_loss_free_rate"], result["narrowing_steps_done"]),
                         ("complete", 93500, 3))
        self.assertEqual([runs(rows)[rate, "I1"] for rate in (75000, 87500, 93500, 100000)], [3, 3, 5, 5])
        # The other forms are finished and not touched again.
        self.assertEqual(runs(rows)[100000, "I2"], 5)
        self.assertEqual(table["forms"]["I2"]["narrowing_steps_done"], 0)
        # 75,000 holds in 3 runs and 87,500 is not measured: two steps. The fifth run at 75,000 loses, and the
        # last step is the middle of 50,000 and 75,000.
        _, answer, table = play(special({(75000, "I2"): ["loss_free"] * 4 + ["lossy"], (87500, "I2"): ["miss"] * 3},
                                        limit=90000))
        self.assertEqual((answer["status"], table["forms"]["I2"]["highest_loss_free_rate"],
                          table["forms"]["I2"]["narrowing_steps_done"]), ("complete", 62500, 3))

    def test_one_after_the_other_down_to_none(self):
        cases = {(rate, "I2"): ["loss_free"] * 3 + ["lossy"] * 2 for rate in (1000, 5000, 10000, 15000, 16000)}
        _, answer, table = play(special(cases, limit=17000))
        self.assertEqual((answer["status"], table["forms"]["I2"]["highest_loss_free_rate"]), ("complete", None))

    def test_short_of_five_is_never_the_highest(self):
        _, answer, table = play(special({(16000, "I1"): ["loss_free"] * 3 + ["miss"] * 3}, limit=17000))
        self.assertEqual((answer["status"], table["forms"]["I1"]["highest_loss_free_rate"]), ("complete", 15000))
        self.assertTrue(at(table, 16000, "I1")["short_of_5"])

    def test_a_middle_rate_that_is_not_measured_ends_the_narrowing(self):
        rows, answer, table = play(special({(15000, "I1"): ["miss"] * 3}, limit=17000))
        result = table["forms"]["I1"]
        self.assertEqual((answer["status"], result["highest_loss_free_rate"], result["narrowing_steps_done"],
                          result["narrowing_ended"]),
                         ("complete", 10000, 1, "the range above 10000/s was not measured"))
        self.assertNotIn((17500, "I1"), runs(rows))
        self.assertEqual(table["forms"]["I2"]["highest_loss_free_rate"], 16000)

    def test_a_grid_rate_that_is_not_measured(self):
        rows, _, table = play(special({(50000, "I1"): ["miss"] * 3}, limit=60000))
        self.assertEqual(table["forms"]["I1"]["narrowing_steps_done"], 0)
        self.assertEqual(table["forms"]["I1"]["narrowing_ended"], "the range above 20000/s was not measured")
        self.assertEqual(table["forms"]["I1"]["highest_loss_free_rate"], 20000)
        self.assertIn((75000, "I2"), runs(rows))
        _, _, table = play(special({(5000, "I1"): ["miss"] * 3}, limit=60000))
        self.assertEqual((table["forms"]["I1"]["highest_loss_free_rate"], table["forms"]["I1"]["not_measured_below"]),
                         (56000, [5000]))

    def test_loss_that_was_set_aside(self):
        for outcome, blocked in (("control_incomplete:lossy", True), ("class_invalid:invalid", True), ("miss:lossy", True),
                                 ("pacing+host_limited:lossy", True), ("control_incomplete:loss_free", False),
                                 ("host_limited:lossy", False), ("clock_guard:invalid", False),
                                 ("receiver_limit+host_limited:lossy", False)):
            with self.subTest(outcome=outcome):
                _, _, table = play(special({(10000, "I1"): [outcome]}, limit=17000))
                self.assertEqual(table["forms"]["I1"]["highest_loss_free_rate"], 5000 if blocked else 16000)
                self.assertEqual(bool(at(table, 10000, "I1")["unexplained"]), blocked)
                self.assertEqual(bool(at(table, 10000, "I1")["loss_set_aside"]), outcome.endswith(":lossy"))
                if blocked:
                    self.assertEqual(table["forms"]["I1"]["narrowing_ended"], "10000/s has an unexplained loss")

    def test_loss_at_a_rate_that_is_not_measured(self):
        """No higher rate is called loss-free over a loss nobody explained, also when its point was not measured."""
        _, _, table = play(special({(10000, "I1"): ["miss:lossy", "miss", "miss"]}, limit=17000))
        self.assertEqual(at(table, 10000, "I1")["state"], "not measured")
        self.assertEqual(table["forms"]["I1"]["highest_loss_free_rate"], 5000)
        # The same with loss-free rates above it: passing over it would name one of them.
        for rate, highest in ((10000, 5000), (1000, None)):
            _, _, table = play(special({(rate, "I1"): ["miss:lossy", "miss", "miss"]}, limit=60000))
            self.assertEqual((at(table, rate, "I1")["state"], at(table, 20000, "I1")["class"]),
                             ("not measured", "loss_free"))
            self.assertEqual((table["forms"]["I1"]["highest_loss_free_rate"], table["forms"]["I1"]["narrowing_ended"]),
                             (highest, f"{rate}/s has an unexplained loss"))
        _, _, table = play(special({(1000, "I1"): ["class_invalid:lossy"]}, limit=17000))
        self.assertEqual((table["forms"]["I1"]["text"], table["forms"]["I1"]["narrowing_ended"]),
                         ("no loss-free rate established", "1000/s has an unexplained loss"))

    def test_the_text_names_loss_that_was_set_aside(self):
        rows, _, table = play(special({(100000, "I1"): ["host_limited+receiver_limit:lossy"]}, limit=200000))
        result = table["forms"]["I1"]
        self.assertEqual((result["highest_loss_free_rate"], len(result["loss_set_aside"])), (100000, 1))
        number = next(row["number"] for row in rows if row["reasons"])
        self.assertTrue(result["text"].endswith(
            f"per second; loss also seen in tries set aside: {number} (host_limited, receiver_limit)"))

    def test_an_incomplete_lower_rate_blocks(self):
        _, answer, table = play(special({(5000, "I1"): ["host_limited"] * 3}, limit=17000))
        self.assertEqual((answer["status"], table["forms"]["I1"]["highest_loss_free_rate"]), ("incomplete", 1000))
        self.assertIn({"rate": 5000, "opens": None, "configuration": "I1", "state": "incomplete"}, table["unfinished"])

    def test_an_incomplete_rate_ends_the_narrowing(self):
        """A grid rate between the loss-free and the lossy ones, and a middle rate."""
        for rate, steps in ((20000, 0), (15000, 1)):
            rows, answer, table = play(special({(rate, "I1"): ["host_limited"] * 3}, limit=22000 if steps == 0 else 17000))
            result = table["forms"]["I1"]
            self.assertEqual((answer["status"], result["highest_loss_free_rate"], result["narrowing_steps_done"],
                              result["narrowing_ended"]), ("incomplete", 10000, steps, f"{rate}/s is incomplete"))
            self.assertEqual(runs(rows)[rate, "I1"], 3)

    def test_high_variability_names_no_highest_rate(self):
        varying = [tried(loader_cpu=100 + 40 * (number % 2)) for number in range(5)]
        _, _, table = play(special({(16000, "I1"): varying}, limit=17000))
        result = table["forms"]["I1"]
        self.assertEqual((result["highest_loss_free_rate"], result["rate_with_high_variability"], result["text"]),
                         (None, 16000, "no loss in 5 of 5 runs of 60 s at 16000 events per second; high variability"))
        self.assertEqual(at(table, 15000, "I1")["valid"], 3, "no step down to a calmer rate")
        self.assertEqual((table["forms"]["I2"]["highest_loss_free_rate"],
                          table["forms"]["I2"]["rate_with_high_variability"]), (16000, None))

    def test_a_latency_that_varies_marks_only_itself(self):
        varying = [tried(send_to_ack_p95=100 + 80 * (number % 2)) for number in range(5)]
        _, _, table = play(special({(16000, "I2"): varying}, limit=17000))
        self.assertEqual((table["forms"]["I2"]["highest_loss_free_rate"], at(table, 16000, "I2")["high_variability"]),
                         (16000, ["send_to_ack_p95"]))

    def test_the_form_without_a_file(self):
        """Its lower rates are measured only when it or the form with a file loses at or below its lowest rate."""
        def world(rate, configuration, number):
            return tried("lossy" if rate and rate > (17000 if configuration == "I1" else 60000) else "loss_free")
        rows, _, table = play(world)
        self.assertEqual(len(runs(rows, "null-lower")), 3)
        self.assertEqual((table["forms"]["I1"]["highest_loss_free_rate"], table["forms"]["I1-null"]["highest_loss_free_rate"]),
                         (16000, 56000))
        rows, _, _ = play(special({}, limit=30000))
        self.assertEqual(len(runs(rows, "null-lower")), 0)
        rows, _, table = play(special({(20000, "I1-null"): ["loss_free", "lossy"]}, limit=30000))
        self.assertEqual(len(runs(rows, "null-lower")), 3)
        self.assertEqual(table["forms"]["I1-null"]["highest_loss_free_rate"], 18500)


class Ends(unittest.TestCase):
    def test_failed_and_disk(self):
        for reason, status in (("step_failed", "stopped_failed"), ("record_unreadable", "stopped_failed"),
                               ("receiver_setting", "stopped_failed"), ("disk", "stopped_disk"),
                               ("pacing+disk", "stopped_disk")):
            rows, answer, table = play(special({(10000, "I1"): [reason]}))
            self.assertEqual((answer["status"], len(rows)), (status, 3))
            self.assertIn({"rate": 100000, "opens": None, "configuration": "I2", "state": "not started"},
                          table["unfinished"])

    def test_invalid_tries_of_the_series(self):
        cases = {(rate, form): ["host_limited"] * 2 for rate in (1000, 5000) for form in ("I1", "I2")}
        _, answer, _ = play(special(cases))
        self.assertEqual(answer["status"], "complete", "eight are allowed")
        rows, answer, table = play(special({**cases, (10000, "I1"): ["host_limited"]}))
        self.assertEqual(answer["status"], "stopped_invalid")
        self.assertEqual(sum(row["reasons"] != [] for row in rows), 9)
        self.assertTrue(table["unfinished"])

    def test_time(self):
        rows, answer, table = play(special({}), seconds=600)
        self.assertEqual((answer["status"], len(rows)), ("stopped_time", 30))
        self.assertEqual({entry["state"] for entry in table["points"] if entry["opens"] is None}, {"incomplete"})
        self.assertEqual([entry["state"] for entry in table["points"] if entry["opens"]], ["not started"] * 2)
        self.assertEqual({form["highest_loss_free_rate"] for form in table["forms"].values()}, {None})
        # Between two blocks every point can be finished and the series still is not.
        rows, answer, table = play(special({}, limit=17000), seconds=400)
        self.assertEqual((answer["status"], len(rows)), ("stopped_time", 45))
        self.assertIn({"configuration": "I2", "state": "0 of 3 narrowing steps"}, table["unfinished"])
        self.assertIn({"configuration": "I2", "state": "open: 10000/s has 3 of 5 valid runs"}, table["unfinished"])
        self.assertIsNone(table["forms"]["I2"]["highest_loss_free_rate"])

    def test_the_last_try_counts_after_the_time(self):
        rows, _, _ = play(special({}))
        self.assertEqual(rules.decide(SERIES, rows, 10 ** 6)["status"], "complete")
        self.assertEqual(rules.decide(SERIES, rows[:-1], 10 ** 6)["status"], "stopped_time")

    def test_a_stricter_second_judgement(self):
        """The table follows the tries as judged now, whatever the series decided while it ran."""
        rows, _, table = play(special({}, limit=17000))
        self.assertEqual(table["unfinished"], [])
        for row in rows:
            if (row["rate"], row["configuration"]) == (16000, "I1") and row["block"] == "highest":
                row["reasons"] = ["host_limited"]
                break
        table = rules.table(SERIES, rows)
        self.assertIn({"rate": 16000, "opens": None, "configuration": "I1", "state": "incomplete"}, table["unfinished"])
        self.assertNotEqual(table["forms"]["I1"]["highest_loss_free_rate"], 16000)


class Bursts(unittest.TestCase):
    def test_three_each(self):
        rows, _, table = play(special({}))
        burst = [row for row in rows if row["block"] == "burst"]
        self.assertEqual([row["configuration"] for row in burst], ["I1", "I2", "I2", "I1", "I1", "I2"])
        self.assertEqual({(row["rate"], row["opens"]) for row in burst}, {(None, 20000)})

    def test_disagreement_asks_for_no_fourth(self):
        rows, _, table = play(special({(None, "I1"): ["lossy"]}))
        entry = at(table, None, "I1")
        self.assertEqual((runs(rows)[None, "I1"], entry["class"], entry["lossy_tries"]), (3, "lossy", 1))

    def test_variation_is_not_judged(self):
        rows, _, table = play(special({(None, "I2"): [tried(throughput=number * 100 + 1) for number in range(3)]}))
        self.assertEqual((runs(rows)[None, "I2"], at(table, None, "I2")["variation"]), (3, {}))

    def test_an_invalid_burst_is_repeated(self):
        rows, answer, _ = play(special({(None, "I2"): ["host_limited"]}))
        self.assertEqual((runs(rows)[None, "I2"], answer["status"]), (4, "complete"))


class Lists(unittest.TestCase):
    """The trials and the cause test: a fixed list, with or without repeats."""
    RUNS = [{"rate": rate, "opens": None, "configuration": form, "loop": loop} for _ in range(2)
            for rate, form in ((1000, "I1"), (2500, "I2")) for loop in (False, True)]

    def play(self, outcomes, repeat=True):
        """outcomes: {(rate, loop): [outcome of each try]}"""
        rows, seen = [], collections.Counter()
        series = {"runs": self.RUNS, "repeat": repeat, "seconds": 60}
        while (answer := rules.decide(series, rows, 0))["action"] == "run":
            key = answer["rate"], answer["loop"]
            given = outcomes.get(key, ())
            row = tried(given[seen[key]] if seen[key] < len(given) else "loss_free")
            seen[key] += 1
            rows.append({"number": len(rows) + 1, **{name: value for name, value in answer.items() if name != "action"},
                         **row})
        return rows, answer, rules.table(series, rows), rules.longest(series)

    def test_the_list_in_its_order(self):
        rows, answer, table, longest = self.play({})
        self.assertEqual([{name: row[name] for name in self.RUNS[0]} for row in rows], self.RUNS)
        self.assertEqual((answer["status"], table["unfinished"], len(table["points"]), longest), ("complete", [], 4, 24))

    def test_repeats(self):
        rows, answer, _, _ = self.play({(1000, True): ["host_limited", "lossy", "miss"], (2500, False): ["miss"]})
        self.assertEqual([(row["block"], row["rate"], row["loop"]) for row in rows[8:]],
                         [("repeat", 1000, True), ("repeat", 2500, False), ("repeat", 1000, True)])
        self.assertEqual(answer["status"], "complete")
        for outcome, tries in (("host_limited", 3), ("miss", 3)):
            rows, answer, table, _ = self.play({(1000, True): [outcome] * 9})
            self.assertEqual((sum((row["rate"], row["loop"]) == (1000, True) for row in rows), answer["status"]),
                             (tries, "incomplete"))
            self.assertEqual(table["unfinished"], [{"rate": 1000, "opens": None, "configuration": "I1", "loop": True,
                                                    "state": "incomplete"}])

    def test_no_repeats(self):
        rows, answer, table, longest = self.play({(1000, True): ["host_limited"]}, repeat=False)
        self.assertEqual((len(rows), answer["status"], longest), (8, "incomplete", 8))
        rows, answer, table, _ = self.play({(2500, True): ["disk"]}, repeat=False)
        self.assertEqual((len(rows), answer["status"]), (4, "stopped_disk"))


class Figures(unittest.TestCase):
    def test_from_a_record(self):
        step = {"configuration": "I2", "records_accepted_by_sink": "130", "workload_elapsed_ns": 2_000_000_000,
                "loader_cpu": {"process_ns": 7}, "receiver_cpu": {"ns": 8},
                "delivery": {"receiver_events": "120", "latency": {
                    "send_to_ack": {"p50": 1, "p95": 2, "p99": 9}, "append_to_ack": {"p50": 3, "p95": 4}}}}
        self.assertEqual(rules.figures(step), {
            "throughput": 60.0, "loader_cpu": 7, "receiver_cpu": 8, "send_to_ack_p50": 1, "send_to_ack_p95": 2,
            "append_to_ack_p50": 3, "append_to_ack_p95": 4})
        for form in ("I1", "I1-null"):
            self.assertEqual(rules.figures({**step, "configuration": form})["throughput"], 65.0)
        self.assertEqual(set(rules.figures({"configuration": "I2", "delivery": None}).values()), {None})
        self.assertIsNone(rules.figures({**step, "workload_elapsed_ns": 0})["throughput"])


class Call(unittest.TestCase):
    def test_next_and_table(self):
        rows, _, _ = play(special({}, limit=17000))
        with tempfile.TemporaryDirectory() as directory:
            series, file = pathlib.Path(directory, "series.json"), pathlib.Path(directory, "rows.ndjson")
            series.write_text(json.dumps(SERIES))
            command = [sys.executable, "-I", str(HERE / "baseline-rules.py")]

            def call(*arguments):
                return subprocess.run([*command, *arguments], capture_output=True, text=True, check=False)
            file.write_text("".join(json.dumps(row) + "\n" for row in rows[:7]))
            both = ("--series", str(series), "--rows", str(file))
            answer = json.loads(call("next", *both, "--elapsed-s", "10").stdout)
            self.assertEqual(answer, {"action": "run", **{name: rows[7][name] for name in
                                                          ("block", "rate", "opens", "configuration", "loop")}})
            self.assertEqual(json.loads(call("table", *both).stdout), rules.table(SERIES, rows[:7]))
            self.assertEqual(call("next", *both).returncode, 2)
            file.write_text(json.dumps(rows[3]) + "\n")
            self.assertEqual(call("next", *both, "--elapsed-s", "10").returncode, 1)
            file.write_text(json.dumps({**rows[0], "reasons": None}) + "\n")
            self.assertEqual(call("next", *both, "--elapsed-s", "10").returncode, 1)


if __name__ == "__main__":
    unittest.main()
