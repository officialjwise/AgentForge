#!/usr/bin/env python3
"""The rules of a baseline series (1D-P.3, part 1): which run comes next, and what each point may say. It
reads the finished tries and starts nothing. Python 3 standard library only.

  baseline-rules.py plan  --series FILE               the first block's order and the longest possible series
  baseline-rules.py next  --series FILE --rows FILE --elapsed-s S
  baseline-rules.py table --series FILE --rows FILE

FILE of --series: {"rates": [...], "null_rates": [...], "seconds": 60, "narrowing_steps": 3,
  "burst_opens": 20000}, or for a fixed list {"runs": [{"rate", "opens", "configuration", "loop"}, ...],
  "repeat": true or false, "seconds": 60}: the trials and the cause test. With repeat, tries that are not valid
  are repeated after the list under the same limits as below; without, nothing is.
FILE of --rows: one JSON object per finished try, in the order they ran, with
  number, block, configuration (I1, I2 or I1-null), rate (null for a burst), opens (null for a paced run),
  loop (whether the idle loop of the cause test ran), class ("loss_free", "lossy", "invalid" or null),
  reasons (why it is not valid; none: valid), figures (see figures()).

What a try is:
  valid     no reason. Loss is a result, not a reason.
  miss      "pacing" is its only reason: the load generator did not reach the rate.
  invalid   any other reason, also together with pacing. Repeated at the end of its block, at most twice per
            point; the ninth invalid try of a series ends it.
  failed    "step_failed", "record_unreadable" or "receiver_setting": the series ends.
  disk      "disk": the series ends.

What a point is (a rate and a configuration, or a burst and a configuration). It needs 3 valid tries; 5 when
the 3 vary above a limit or disagree about loss, or when it is to be the highest loss-free rate.
  not started, incomplete   never judged. Incomplete is also a point that needs 5 valid tries and has fewer,
                            while more were still allowed
  not measured              3 misses before 3 valid tries (so never 3 in 5): neither passed nor lossy
  measured                  loss_free when every valid try is, otherwise lossy, with the split
A point that needs 5 valid tries and has 3 misses gets no further one: it is measured with what it has,
"short of 5", and is never the highest loss-free rate.
A rate where a try that shows loss, or could not account for it, was set aside for anything but the host, a
pause or the receiver's limit is not called loss-free: "unexplained". Nor is any rate above it.
A highest rate whose throughput or CPU time still varies above its limit after 5 valid tries is not named the
highest loss-free rate: the text says what was seen and "high variability", and no lower rate takes its place.

Exit status: 0 done; 1 the rows do not follow these rules; 2 usage.
"""

import argparse
import json
import statistics
import sys

ENDS = {"step_failed": "failed", "record_unreadable": "failed", "receiver_setting": "failed", "disk": "disk"}
OUTSIDE = {"host_limited", "clock_guard", "receiver_limit"}
CV_LIMIT = 0.05
CV_FIGURES = ("throughput", "loader_cpu", "receiver_cpu")
SPREAD_LIMITS = {"send_to_ack_p50": 0.311, "send_to_ack_p95": 0.311, "append_to_ack_p50": 0.138,
                 "append_to_ack_p95": 0.138}
BASE, FULL, MISSES = 3, 5, 3
INVALID_PER_POINT, INVALID_PER_SERIES = 2, 8
ROUNDING = 500
TIME_LIMIT_S = 5 * 3600
FORMS = ("I1", "I2", "I1-null")


class RowsError(Exception):
    pass


# --- one try, one point ---------------------------------------------------------------------------

def member(value, *path):
    for name in path:
        value = value.get(name) if isinstance(value, dict) else None
    return value


def integer(value):
    """A count or a decimal string; None for anything else."""
    if isinstance(value, str) and value.isascii() and value.isdigit():
        return int(value)
    return value if isinstance(value, int) and not isinstance(value, bool) and value >= 0 else None


def figures(step):
    """The figures of a step's record (capacity-step.json) whose variation is judged; unknown is null."""
    events = integer(member(step, "delivery", "receiver_events") if step.get("configuration") == "I2"
                     else step.get("records_accepted_by_sink"))
    elapsed = integer(step.get("workload_elapsed_ns"))
    result = {"throughput": None if events is None or not elapsed else events / (elapsed / 1e9),
              "loader_cpu": integer(member(step, "loader_cpu", "process_ns")),
              "receiver_cpu": integer(member(step, "receiver_cpu", "ns"))}
    for name in SPREAD_LIMITS:
        latency, _, percentile = name.rpartition("_")
        result[name] = integer(member(step, "delivery", "latency", latency, percentile))
    return result


def kind(row):
    reasons = row["reasons"]
    for reason in reasons:
        if reason in ENDS:
            return ENDS[reason]
    if not reasons:
        return "valid" if row["class"] in ("loss_free", "lossy") else "invalid"
    return "miss" if reasons == ["pacing"] else "invalid"


def unexplained(row):
    """Set aside, not shown to be without loss, and not for a reason from outside the measurement."""
    return (kind(row) in ("miss", "invalid") and row["class"] != "loss_free"
            and not (row["reasons"] and set(row["reasons"]) <= OUTSIDE))


def cv(values):
    if None in values or statistics.mean(values) <= 0:
        return None
    return statistics.stdev(values) / statistics.mean(values)


def spread(values):
    if None in values or statistics.median(values) <= 0:
        return None
    return (max(values) - min(values)) / statistics.median(values)


def variation(configuration, valid):
    """Every figure of the form with its variation and whether it is above its limit; unknown is above."""
    result = {}
    if len(valid) < 2:
        return result
    names = [name for name in CV_FIGURES if name != "receiver_cpu" or configuration == "I2"]
    names += list(SPREAD_LIMITS) if configuration == "I2" else []
    for name in names:
        values = [row["figures"].get(name) for row in valid]
        value = cv(values) if name in CV_FIGURES else spread(values)
        limit = CV_LIMIT if name in CV_FIGURES else SPREAD_LIMITS[name]
        result[name] = {"value": value, "limit": limit, "above": value is None or value > limit}
    return result


def point(rows, configuration, burst=False, full=False):
    """The state of one point from its own tries; full: it is to be the highest loss-free rate."""
    kinds = [kind(row) for row in rows]
    valid = [row for row, what in zip(rows, kinds) if what == "valid"]
    lossy = sum(row["class"] == "lossy" for row in valid)
    varies = {} if burst else variation(configuration, valid)
    above = sorted(name for name, value in varies.items() if value["above"])
    # Whether 5 are needed is settled by the first 3 and stays: a fourth that calms the figures ends nothing.
    first = valid[:BASE]
    asks = not burst and len(first) == BASE and (
        full or len({row["class"] for row in first}) > 1
        or any(value["above"] for value in variation(configuration, first).values()))
    needed = FULL if asks else BASE
    result = {"tries": len(rows), "valid": len(valid), "misses": kinds.count("miss"), "invalid": kinds.count("invalid"),
              "needed": needed, "loss_free_tries": len(valid) - lossy, "lossy_tries": lossy, "variation": varies,
              "high_variability": [], "unexplained": [row["number"] for row in rows if unexplained(row)],
              "loss_set_aside": [{"number": row["number"], "reasons": row["reasons"]} for row, what in zip(rows, kinds)
                                 if what in ("miss", "invalid") and row["class"] == "lossy"],
              "short_of_5": False, "class": None, "more": False}
    done = len(valid) >= needed
    # The point's own room for one more try; the series' limits are not the point's.
    room = result["misses"] < MISSES and result["invalid"] <= INVALID_PER_POINT
    if not rows:
        result.update(state="not started", more=True)
    elif result["misses"] >= MISSES and len(valid) < BASE:
        result["state"] = "not measured"
    elif done or (result["misses"] >= MISSES and len(valid) >= BASE):
        result.update(state="measured", **{"class": "lossy" if lossy else "loss_free", "short_of_5": not done,
                                           "high_variability": above if needed == FULL else []})
    else:
        result.update(state="incomplete", more=room)
    return result


# --- a form: its rates ----------------------------------------------------------------------------

def loss_free(state):
    return state["state"] == "measured" and state["class"] == "loss_free" and not state["unexplained"]


def lower_end(states):
    """The highest rate that is loss-free while every lower one is too; a rate that was not measured is passed
    over and named; one that is incomplete, not started or has an unexplained loss is not."""
    found = None
    for rate in sorted(states):
        if loss_free(states[rate]):
            found = rate
        elif states[rate]["state"] != "not measured" or states[rate]["unexplained"]:
            break
    return found


def middle(states):
    """(the next rate of the narrowing, None) or (None, why there is none)."""
    low = lower_end(states)
    above = [rate for rate in sorted(states) if low is None or rate > low]
    if above and states[above[0]]["unexplained"] and states[above[0]]["class"] != "lossy":
        return None, f"{above[0]}/s has an unexplained loss"
    if low is None:
        return None, "no loss-free rate below a lossy one"
    if not above:
        return None, "no lossy rate above; the highest loss-free rate is at least this one"
    if any(states[rate]["state"] == "measured" and states[rate]["class"] == "lossy" for rate in above):
        first = above[0]
        if states[first]["state"] in ("incomplete", "not started"):
            return None, f"{first}/s is {states[first]['state']}"
        if states[first]["state"] != "measured" or states[first]["class"] != "lossy":
            return None, f"the range above {low}/s was not measured"
        rate = (low + first) // 2 // ROUNDING * ROUNDING
        return (rate, None) if low < rate < first else (None, "the pair is closer than the rounding")
    return None, f"no lossy rate above {low}/s; what is above it was not measured"


# --- the series -----------------------------------------------------------------------------------

class Tries:
    """The finished tries in their order. ask() takes the next one, or stops when it has not run yet."""

    class Next(Exception):
        def __init__(self, request):
            super().__init__()
            self.request = request

    class End(Exception):
        def __init__(self, status, reason):
            super().__init__()
            self.status, self.reason = status, reason

    def __init__(self, rows):
        self.rows, self.used, self.invalid = rows, 0, 0

    def ask(self, block, rate, configuration, opens=None, loop=False):
        request = {"block": block, "rate": rate, "opens": opens, "configuration": configuration, "loop": loop}
        if self.used == len(self.rows):
            raise self.Next(request)
        row = self.rows[self.used]
        if {name: row.get(name) for name in request} != request:
            raise RowsError(f"try {self.used + 1} is not the one the rules ask for: {json.dumps(request)}")
        self.used += 1
        what = kind(row)
        if what in ("failed", "disk"):
            raise self.End(f"stopped_{what}", f"try {row['number']}: {', '.join(row['reasons'])}")
        self.invalid += what == "invalid"
        if self.invalid > INVALID_PER_SERIES:
            raise self.End("stopped_invalid", f"more than {INVALID_PER_SERIES} invalid tries")

    def of(self, rate, configuration, opens=None):
        return [row for row in self.rows[:self.used] if (row["rate"], row["configuration"], row["opens"]) ==
                (rate, configuration, opens)]


def first_order(points):
    """Three rounds; the rates start at another place in each, and the forms run backwards in every second."""
    rates = sorted({rate for rate, _ in points})
    order = []
    for number in range(BASE):
        start = (number + 1) % len(rates)
        for rate in rates[start:] + rates[:start]:
            forms = [form for form in FORMS if (rate, form) in points]
            order += [(rate, form) for form in (forms if number % 2 == 0 else reversed(forms))]
    return order


def run_block(tries, block, points, full=False):
    """The three planned rounds, then one further try for each point that needs one, until none does."""
    if not full:
        for rate, form in first_order(points):
            tries.ask(block, rate, form)
    while True:
        open_points = [(rate, form) for rate, form in sorted(points, key=lambda entry: (entry[0], FORMS.index(entry[1])))
                       if point(tries.of(rate, form), form, full=full)["more"]]
        if not open_points:
            return
        for rate, form in open_points:
            tries.ask(block, rate, form)


def states_of(tries, form, full=()):
    rates = {row["rate"] for row in tries.rows[:tries.used] if row["configuration"] == form and row["rate"] is not None}
    return {rate: point(tries.of(rate, form), form, full=rate in full) for rate in rates}


def search(series, tries):
    """The narrowing, then 5 valid tries for the candidate of each form. When a candidate fails there, the
    narrowing steps its form has left are done with the new pair, and the next candidate gets its 5."""
    asked, steps, number = {form: set() for form in FORMS}, dict.fromkeys(FORMS, 0), 0
    while True:
        found = {(middle(states_of(tries, form, asked[form]))[0], form) for form in FORMS
                 if steps[form] < series["narrowing_steps"]}
        found = {(rate, form) for rate, form in found if rate is not None}
        if found:
            number += 1
            for _, form in found:
                steps[form] += 1
            run_block(tries, f"narrowing-{number}", found)
            continue
        wanted = set()
        for form in FORMS:
            candidate = highest(states_of(tries, form, asked[form]))[0]
            if candidate is not None and candidate not in asked[form]:
                asked[form].add(candidate)
                wanted.add((candidate, form))
        if not wanted:
            return
        run_block(tries, "highest", wanted, full=True)


def highest(states):
    """(the highest rate that may still be, or is, the highest loss-free one, its state)."""
    usable = dict(states)
    while (rate := lower_end(usable)) is not None:
        if not usable[rate]["short_of_5"]:
            return rate, usable[rate]
        # Short of 5: never the highest, but it stands as a loss-free rate below others.
        usable = {other: state for other, state in usable.items() if other < rate}
    return None, None


def run_list(series, tries):
    """The fixed list, then, when the series repeats, one further try for each point that is short of the
    number of runs the list plans for it, until none is."""
    def key(run):
        return run["rate"], run["opens"], run["configuration"], run["loop"]

    for run in series["runs"]:
        tries.ask("list", run["rate"], run["configuration"], run["opens"], run["loop"])
    while series["repeat"]:
        again = []
        for point_key in dict.fromkeys(key(run) for run in series["runs"]):
            kinds = [kind(row) for row in tries.rows[:tries.used] if key(row) == point_key]
            if (kinds.count("valid") < sum(key(run) == point_key for run in series["runs"])
                    and kinds.count("miss") < MISSES and kinds.count("invalid") <= INVALID_PER_POINT):
                again.append(point_key)
        if not again:
            return
        for rate, opens, configuration, loop in again:
            tries.ask("repeat", rate, configuration, opens, loop)


def list_table(series, rows):
    points = []
    for run in series["runs"]:
        entry = {name: run[name] for name in ("rate", "opens", "configuration", "loop")}
        if any(entry.items() <= point.items() for point in points):
            continue
        own = [row for row in rows if {name: row[name] for name in entry} == entry]
        kinds = [kind(row) for row in own]
        needed, valid = sum(entry.items() <= other.items() for other in series["runs"]), kinds.count("valid")
        points.append({**entry, "needed": needed, "tries": len(own), "valid": valid, "misses": kinds.count("miss"),
                       "invalid": kinds.count("invalid"), "state": "finished" if valid >= needed else
                       "incomplete" if own else "not started"})
    unfinished = [{name: point[name] for name in ("rate", "opens", "configuration", "loop", "state")}
                  for point in points if point["state"] != "finished"]
    return {"points": points, "unfinished": unfinished}


def walk(series, tries):
    if "runs" in series:
        run_list(series, tries)
        return
    grid = {(rate, form) for rate in series["rates"] for form in ("I1", "I2")}
    grid |= {(rate, "I1-null") for rate in series["null_rates"]}
    run_block(tries, "grid", grid)
    lowest_null = min(series["null_rates"], default=0)
    if any(rate <= lowest_null and state["state"] == "measured" and state["class"] == "lossy"
           for form in ("I1", "I1-null") for rate, state in states_of(tries, form).items()):
        lower = {(rate, "I1-null") for rate in series["rates"] if rate < lowest_null}
        if lower:
            run_block(tries, "null-lower", lower)
    search(series, tries)
    burst_block(series, tries)


def burst_block(series, tries):
    opens = series["burst_opens"]
    if not opens:
        return
    for number in range(BASE):
        for form in (("I1", "I2") if number % 2 == 0 else ("I2", "I1")):
            tries.ask("burst", None, form, opens)
    while open_forms := [form for form in ("I1", "I2")
                         if point(tries.of(None, form, opens), form, burst=True)["more"]]:
        for form in open_forms:
            tries.ask("burst", None, form, opens)


def decide(series, rows, elapsed_s):
    tries = Tries(rows)
    try:
        walk(series, tries)
    except Tries.Next as asked:
        if elapsed_s >= TIME_LIMIT_S:
            return {"action": "end", "status": "stopped_time", "reason": f"{TIME_LIMIT_S} s are over"}
        return {"action": "run", **asked.request}
    except Tries.End as end:
        answer = {"action": "end", "status": end.status, "reason": end.reason}
    else:
        unfinished = table(series, rows)["unfinished"]
        answer = {"action": "end", "status": "incomplete" if unfinished else "complete",
                  "reason": f"{len(unfinished)} unfinished points" if unfinished else None}
    if tries.used != len(rows):
        raise RowsError("there are tries after the end of the series")
    return answer


# --- the result -----------------------------------------------------------------------------------

def form_result(form, states, steps_done, seconds):
    """What the text may say about one form."""
    rate, state = highest(states)
    next_rate, narrowing_end = middle(states)
    result = {"highest_loss_free_rate": None, "text": "no loss-free rate established", "narrowing_steps_done": steps_done,
              "narrowing_ended": narrowing_end, "narrowing_next": next_rate, "not_measured_below": [],
              "rate_with_high_variability": None, "loss_set_aside": [], "open": False}
    below = [other for other in sorted(states) if rate is not None and other <= rate]
    if rate is not None and state["valid"] >= FULL:
        by_counters = " by the counters, without an event file" if form == "I1-null" else ""
        # A latency that varies marks that latency only.
        varies = any(name in CV_FIGURES for name in state["high_variability"])
        result.update({"rate_with_high_variability" if varies else "highest_loss_free_rate": rate},
                      text=f"no loss in {state['valid']} of {state['valid']} runs of {seconds} s at {rate} events "
                           f"per second{by_counters}{'; high variability' if varies else ''}"
                           + ("; loss also seen in tries set aside: " + ", ".join(
                               f"{entry['number']} ({', '.join(entry['reasons'])})" for entry in state["loss_set_aside"])
                              if state["loss_set_aside"] else ""),
                      loss_set_aside=state["loss_set_aside"],
                      not_measured_below=[other for other in below if states[other]["state"] == "not measured"])
    elif rate is not None:
        result.update(text=f"open: {rate}/s has {state['valid']} of {FULL} valid runs", open=True)
    return result


def table(series, rows):
    """From the plan, not from the rows: a point that never ran is in it. The states come from the tries as
    they are judged now, so a later, stricter judgement changes them."""
    if "runs" in series:
        return list_table(series, rows)
    planned = [(rate, form) for rate in sorted(series["rates"]) for form in ("I1", "I2")]
    planned += [(rate, "I1-null") for rate in sorted(series["null_rates"])]
    blocks = {}
    for row in rows:
        blocks.setdefault((row["rate"], row["configuration"], row["opens"]), set()).add(row["block"])
    planned += [(rate, form) for rate, form, opens in sorted(blocks, key=str)
                if opens is None and (rate, form) not in planned]
    points, forms = [], {form: {} for form in FORMS}
    for rate, form in planned:
        own = [row for row in rows if (row["rate"], row["configuration"], row["opens"]) == (rate, form, None)]
        state = point(own, form, full="highest" in blocks.get((rate, form, None), ()))
        forms[form][rate] = state
        points.append({"rate": rate, "opens": None, "configuration": form, **state})
    if opens := series["burst_opens"]:
        for form in ("I1", "I2"):
            own = [row for row in rows if (row["configuration"], row["opens"]) == (form, opens)]
            points.append({"rate": None, "opens": opens, "configuration": form, **point(own, form, burst=True)})
    steps = {form: len({row["block"] for row in rows if row["configuration"] == form
                        and row["block"].startswith("narrowing-")}) for form in FORMS}
    unfinished = [{name: entry[name] for name in ("rate", "opens", "configuration", "state")} for entry in points
                  if entry["state"] in ("not started", "incomplete")]
    results = {form: form_result(form, forms[form], steps[form], series["seconds"]) for form in FORMS if forms[form]}
    for form, result in results.items():
        if result["narrowing_next"] is not None and steps[form] < series["narrowing_steps"]:
            unfinished.append({"configuration": form, "state": f"{steps[form]} of {series['narrowing_steps']} "
                                                               "narrowing steps"})
        if result["open"]:
            unfinished.append({"configuration": form, "state": result["text"]})
    return {"points": points, "unfinished": unfinished, "forms": results}


def longest(series):
    """Every point with 5 valid tries and 2 misses, the repeats of the whole series, the bursts."""
    if "runs" in series:
        points = {json.dumps(run, sort_keys=True) for run in series["runs"]}
        return len(series["runs"]) + ((MISSES - 1) * len(points) + INVALID_PER_SERIES if series["repeat"] else 0)
    grid = 2 * len(series["rates"]) + len(series["null_rates"])
    lower = sum(rate < min(series["null_rates"], default=0) for rate in series["rates"])
    paced = grid + lower + series["narrowing_steps"] * len(FORMS)
    return paced * (FULL + MISSES - 1) + (2 * BASE if series["burst_opens"] else 0) + INVALID_PER_SERIES


def plan(series):
    """The first block in its order, and how long the series can become."""
    if "runs" in series:
        first = series["runs"]
    else:
        grid = {(rate, form) for rate in series["rates"] for form in ("I1", "I2")}
        grid |= {(rate, "I1-null") for rate in series["null_rates"]}
        first = [{"rate": rate, "configuration": form} for rate, form in first_order(grid)]
    return {"first_block": first, "longest_possible_runs": longest(series), "time_limit_s": TIME_LIMIT_S}


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("action", choices=("plan", "next", "table"))
    parser.add_argument("--series", required=True)
    parser.add_argument("--rows")
    parser.add_argument("--elapsed-s", type=float)
    arguments = parser.parse_args()
    if (arguments.rows is None) != (arguments.action == "plan") or \
            (arguments.elapsed_s is None) == (arguments.action == "next"):
        parser.error("next needs --rows and --elapsed-s, table needs --rows, plan neither")
    with open(arguments.series, encoding="utf-8") as file:
        series = json.load(file)
    rows = []
    if arguments.rows is not None:
        with open(arguments.rows, encoding="utf-8") as file:
            rows = [json.loads(line) for line in file]
    try:
        if arguments.action == "plan":
            result = plan(series)
        elif arguments.action == "next":
            result = decide(series, rows, arguments.elapsed_s)
        else:
            result = table(series, rows)
    except (RowsError, KeyError, TypeError) as error:
        print(f"baseline-rules: {error!r}", file=sys.stderr)
        return 1
    json.dump(result, sys.stdout)
    print()
    return 0


if __name__ == "__main__":
    sys.exit(main())
