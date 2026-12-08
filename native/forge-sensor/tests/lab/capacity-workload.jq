# Maps the load generator's record to the workload fields of capacity-step.json (schema 1.2).
# Input: the record af_lab_workload printed, agentforge.sensor.lab_open_rate for a paced step
# (--rate-opens) or agentforge.sensor.lab_open_timing for a burst (--burst-opens).
# Arguments: --arg kind rate|burst, --arg rate <per second>, --arg seconds <s>, --arg burst <opens>.
#
# Every value is copied as reported. jq's `//` operator replaces false as well as null, so the
# 60fb75a harness recorded the generator's met_requested_rate false as null, and run-capacity.sh
# read it with `// true`, which made every step count as met (defect #2 of the corrected sweep,
# docs/evidence/phase-1d/README.md section 2). This program does not use `//`.
#
# The generator's own achieved_per_second is truncated to an integer, and its met_requested_rate
# is false whenever the 30 s deadline cut even one open short of rate * seconds. The pacing
# decision is therefore made by capacity_pacing (capacity-lib.sh) from the exact counts recorded
# here, with an explicit tolerance; the generator's flag is kept as reported, for reference.

def field($name): if type == "object" and has($name) then .[$name] else null end;
def count: type == "number" and . >= 0 and . == floor;

field("opens") as $opens
| field("elapsed_ns") as $elapsed
| {
    offered_opens: $opens,
    workload_target_opens:
      (if $kind == "rate" then ($rate | tonumber) * ($seconds | tonumber)
       else ($burst | tonumber) end),
    workload_elapsed_ns: $elapsed,
    achieved_rate_per_second: field("achieved_per_second"),
    achieved_rate_per_second_exact:
      (if ($opens | count) and ($elapsed | count) and $elapsed > 0
       then ($opens * 1e9 / $elapsed * 1000 | round) / 1000
       else null end),
    workload_max_backlog_opens: field("max_backlog_opens"),
    workload_met_requested_rate: field("met_requested_rate")
  }
